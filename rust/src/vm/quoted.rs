use super::{
    Q_ESC_BACKSLASH, Q_ESC_DOUBLED, Q_ESC_NONE, QF_ESC_MASK, QF_HAS_PREFIX, QF_MULTILINE,
    QF_PREFIX_FOLD, QF_TRIPLE, QuotedRule, VMTrans, match_prefix,
};
use crate::cursor::{find_byte, find_byte2, find_byte3, find_bytes, scan_escape};
use crate::{Emitter, TokenKind};

pub(super) fn exec_quoted(
    src_str: &str,
    pos: usize,
    r: &QuotedRule,
    e: &mut Emitter<'_>,
) -> Option<(usize, VMTrans)> {
    let src = src_str.as_bytes();
    let n = src.len();
    let flags = r.flags;
    let q = r.quote_byte;
    let mut body_pos = pos + 1;
    if flags & QF_HAS_PREFIX != 0 {
        if !match_prefix(src, pos, r.prefix, flags & QF_PREFIX_FOLD != 0) {
            return None;
        }
        let q_pos = pos + r.prefix.len();
        if q_pos >= n || src[q_pos] != q {
            return None;
        }
        body_pos = q_pos + 1;
    }

    let esc_mode = flags & QF_ESC_MASK;
    let multiline = flags & QF_MULTILINE != 0;

    if flags & QF_TRIPLE != 0 {
        if body_pos + 1 >= n || src[body_pos] != q || src[body_pos + 1] != q {
            return None;
        }
        let close_seq = &src[body_pos - 1..body_pos + 2];
        let end = scan_triple_quoted(src_str, pos, body_pos + 2, close_seq, r, e);
        return Some((end, r.trans));
    }

    let end = match esc_mode {
        Q_ESC_NONE => {
            let end = scan_raw_quoted(src, body_pos, q, multiline);
            e.emit_vm(pos, end, r.emit);
            end
        }
        Q_ESC_DOUBLED => scan_doubled_quoted(src, pos, body_pos, q, multiline, r.emit, e),
        _ => scan_backslash_quoted(src_str, pos, body_pos, r, e),
    };
    Some((end, r.trans))
}

#[inline]
fn scan_raw_quoted(src: &[u8], body_pos: usize, q: u8, multiline: bool) -> usize {
    let n = src.len();
    if multiline {
        find_byte(&src[body_pos..], q)
            .map(|idx| body_pos + idx + 1)
            .unwrap_or(n)
    } else if let Some(idx) = find_byte2(&src[body_pos..], q, b'\n') {
        let p = body_pos + idx;
        if src[p] == q { p + 1 } else { p }
    } else {
        n
    }
}

#[inline]
fn emit_escape_seg(
    e: &mut Emitter<'_>,
    seg_start: usize,
    esc_start: usize,
    esc_end: usize,
    kind: TokenKind,
) -> usize {
    if esc_start > seg_start {
        e.emit_vm(seg_start, esc_start, kind);
    }
    e.emit_vm(esc_start, esc_end, TokenKind::Escape);
    esc_end
}

#[inline]
fn trailing_quotes(src: &[u8], mut end: usize, q: u8) -> usize {
    let stop = (end + 2).min(src.len());
    while end < stop && src[end] == q {
        end += 1;
    }
    end
}

fn scan_doubled_quoted(
    src: &[u8],
    start: usize,
    body_pos: usize,
    q: u8,
    multiline: bool,
    kind: TokenKind,
    e: &mut Emitter<'_>,
) -> usize {
    let n = src.len();
    let mut seg_start = start;
    let mut i = body_pos;
    while i < n {
        let hit = if multiline {
            find_byte(&src[i..], q)
        } else {
            find_byte2(&src[i..], q, b'\n')
        };
        let Some(rel) = hit else { break };
        i += rel;
        if src[i] == q {
            if i + 1 < n && src[i + 1] == q {
                i = emit_escape_seg(e, seg_start, i, i + 2, kind);
                seg_start = i;
                continue;
            }
            e.emit_vm(seg_start, i + 1, kind);
            return i + 1;
        }
        if i > seg_start {
            e.emit_vm(seg_start, i, kind);
        }
        return i;
    }
    if n > seg_start {
        e.emit_vm(seg_start, n, kind);
    }
    n
}

fn scan_backslash_quoted(
    src_str: &str,
    start: usize,
    body_pos: usize,
    r: &QuotedRule,
    e: &mut Emitter<'_>,
) -> usize {
    let src = src_str.as_bytes();
    let n = src.len();
    let (q, kind) = (r.quote_byte, r.emit);
    let multiline = r.flags & QF_MULTILINE != 0;
    let emit_esc = (r.flags & QF_ESC_MASK) == Q_ESC_BACKSLASH;
    let mut seg_start = start;
    let mut j = body_pos;
    while j < n {
        let hit = if multiline {
            find_byte2(&src[j..], q, b'\\')
        } else {
            find_byte3(&src[j..], q, b'\\', b'\n')
        };
        let Some(rel) = hit else { break };
        j += rel;
        let c = src[j];
        if c == q {
            e.emit_vm(seg_start, j + 1, kind);
            return j + 1;
        }
        if c == b'\n' {
            if j > seg_start {
                e.emit_vm(seg_start, j, kind);
            }
            return j;
        }
        if j + 1 >= n {
            break;
        }
        if emit_esc {
            let esc_end = scan_escape(src_str, j, r.esc_flags);
            j = emit_escape_seg(e, seg_start, j, esc_end, kind);
            seg_start = j;
        } else {
            j += if !multiline && src[j + 1] == b'\n' {
                1
            } else {
                2
            };
        }
    }
    if n > seg_start {
        e.emit_vm(seg_start, n, kind);
    }
    n
}

fn scan_triple_quoted(
    src_str: &str,
    start: usize,
    body_pos: usize,
    close_delim: &[u8],
    r: &QuotedRule,
    e: &mut Emitter<'_>,
) -> usize {
    let src = src_str.as_bytes();
    let n = src.len();
    let (c0, clen) = (close_delim[0], close_delim.len());
    let esc_mode = r.flags & QF_ESC_MASK;
    let kind = r.emit;
    if esc_mode == Q_ESC_NONE {
        let end = find_bytes(&src[body_pos..], close_delim)
            .map(|idx| trailing_quotes(src, body_pos + idx + clen, c0))
            .unwrap_or(n);
        e.emit_vm(start, end, kind);
        return end;
    }

    let escapes = esc_mode == Q_ESC_BACKSLASH;
    let mut seg_start = start;
    let mut i = body_pos;
    while i < n {
        let Some(rel) = find_byte2(&src[i..], c0, b'\\') else {
            break;
        };
        i += rel;
        if src[i] == c0 {
            if src[i..].starts_with(close_delim) {
                let end = trailing_quotes(src, i + clen, c0);
                e.emit_vm(seg_start, end, kind);
                return end;
            }
            i += 1;
            continue;
        }
        if i + 1 >= n {
            break;
        }
        if escapes {
            let esc_end = scan_escape(src_str, i, r.esc_flags);
            i = emit_escape_seg(e, seg_start, i, esc_end, kind);
            seg_start = i;
        } else {
            i += 2;
        }
    }
    if n > seg_start {
        e.emit_vm(seg_start, n, kind);
    }
    n
}
