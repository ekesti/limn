use super::{
    Q_ESC_BACKSLASH, Q_ESC_DOUBLED, Q_ESC_NONE, QF_ESC_MASK, QF_HAS_PREFIX, QF_MULTILINE,
    QF_PREFIX_FOLD, QF_TRIPLE, QuotedRule, VMTrans, find_nl, match_prefix,
};
use crate::cursor::{find_byte, find_bytes, scan_escape};
use crate::{Emitter, TokenKind};

const QUOTE_CLASS: [u8; 256] = {
    let mut t = [0u8; 256];
    t[b'\n' as usize] = 1 << 0;
    t[b'\\' as usize] = 1 << 1;
    t[b'"' as usize] = 1 << 2;
    t[b'\'' as usize] = 1 << 3;
    t[b'`' as usize] = 1 << 4;
    t
};

#[inline]
pub(super) const fn quote_stop_mask(q: u8, multiline: bool) -> u8 {
    let base = (1 << 1) | if multiline { 0 } else { 1 << 0 };
    match q {
        b'"' => base | (1 << 2),
        b'\'' => base | (1 << 3),
        b'`' => base | (1 << 4),
        _ => 0,
    }
}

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
        let end = scan_triple_quoted(src_str, pos, body_pos + 2, close_seq, esc_mode, r.emit, e);
        return Some((end, r.trans));
    }

    if esc_mode == Q_ESC_DOUBLED {
        let end = scan_doubled_quoted(src, pos, body_pos, q, multiline, r.emit, e);
        return Some((end, r.trans));
    }

    if esc_mode == Q_ESC_NONE {
        let end = scan_raw_quoted(src, body_pos, q, multiline);
        e.emit(pos, end, r.emit);
        return Some((end, r.trans));
    }

    let end = scan_fast_backslash_quoted(
        src_str,
        pos,
        body_pos,
        q,
        multiline,
        esc_mode == Q_ESC_BACKSLASH,
        r.stop_mask,
        r.emit,
        e,
    );
    Some((end, r.trans))
}

#[inline]
pub(super) fn scan_fast_quoted(
    src_str: &str,
    start: usize,
    fq: &QuotedRule,
    e: &mut Emitter<'_>,
) -> usize {
    let esc_mode = fq.flags & QF_ESC_MASK;
    let multiline = fq.flags & QF_MULTILINE != 0;
    if esc_mode == Q_ESC_NONE {
        let end = scan_raw_quoted(src_str.as_bytes(), start + 1, fq.quote_byte, multiline);
        e.emit(start, end, fq.emit);
        return end;
    }
    scan_fast_backslash_quoted(
        src_str,
        start,
        start + 1,
        fq.quote_byte,
        multiline,
        esc_mode == Q_ESC_BACKSLASH,
        fq.stop_mask,
        fq.emit,
        e,
    )
}

#[allow(clippy::too_many_arguments)]
#[inline]
fn scan_fast_backslash_quoted(
    src_str: &str,
    start: usize,
    body_pos: usize,
    q: u8,
    multiline: bool,
    emit_esc: bool,
    stop_mask: u8,
    kind: TokenKind,
    e: &mut Emitter<'_>,
) -> usize {
    let src = src_str.as_bytes();
    let n = src.len();
    if stop_mask != 0 {
        let mut j = body_pos;
        while j < n && QUOTE_CLASS[src[j] as usize] & stop_mask == 0 {
            j += 1;
        }
        if j < n && src[j] == b'\\' {
            return scan_quoted_backslash(src_str, start, j, q, multiline, emit_esc, kind, e);
        }
        let end = if j < n && src[j] == q { j + 1 } else { j };
        e.emit(start, end, kind);
        return end;
    }
    scan_quoted_backslash(src_str, start, body_pos, q, multiline, emit_esc, kind, e)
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
        let c = src[i];
        if c == q {
            if i + 1 < n && src[i + 1] == q {
                if i > seg_start {
                    e.emit(seg_start, i, kind);
                }
                e.emit(i, i + 2, TokenKind::Escape);
                i += 2;
                seg_start = i;
                continue;
            }
            e.emit(seg_start, i + 1, kind);
            return i + 1;
        }
        if c == b'\n' && !multiline {
            if i > seg_start {
                e.emit(seg_start, i, kind);
            }
            return i;
        }
        i += 1;
    }
    if n > seg_start {
        e.emit(seg_start, n, kind);
    }
    n
}

#[inline]
fn scan_raw_quoted(src: &[u8], body_pos: usize, q: u8, multiline: bool) -> usize {
    let n = src.len();
    if let Some(idx) = find_byte(&src[body_pos..], q) {
        if multiline {
            body_pos + idx + 1
        } else {
            find_byte(&src[body_pos..body_pos + idx], b'\n')
                .map(|nl| body_pos + nl)
                .unwrap_or(body_pos + idx + 1)
        }
    } else if !multiline {
        find_nl(src, body_pos, n)
    } else {
        n
    }
}

#[allow(clippy::too_many_arguments)]
fn scan_quoted_backslash(
    src_str: &str,
    start: usize,
    scan_start: usize,
    q: u8,
    multiline: bool,
    emit_esc: bool,
    kind: TokenKind,
    e: &mut Emitter<'_>,
) -> usize {
    let src = src_str.as_bytes();
    let n = src.len();
    let mut seg_start = start;
    let mut j = scan_start;
    while j < n {
        let c = src[j];
        if c == q {
            e.emit(seg_start, j + 1, kind);
            return j + 1;
        }
        if c == b'\n' && !multiline {
            if j > seg_start {
                e.emit(seg_start, j, kind);
            }
            return j;
        }
        if c == b'\\' && j + 1 < n {
            if emit_esc {
                if j > seg_start {
                    e.emit(seg_start, j, kind);
                }
                let esc_end = scan_escape(src_str, j);
                e.emit(j, esc_end, TokenKind::Escape);
                j = esc_end;
                seg_start = j;
                continue;
            }
            j += 2;
            continue;
        }
        j += 1;
    }
    if n > seg_start {
        e.emit(seg_start, n, kind);
    }
    n
}

fn scan_triple_quoted(
    src_str: &str,
    start: usize,
    body_pos: usize,
    close_delim: &[u8],
    esc_mode: u8,
    kind: TokenKind,
    e: &mut Emitter<'_>,
) -> usize {
    let src = src_str.as_bytes();
    let n = src.len();
    let c0 = close_delim[0];
    let clen = close_delim.len();
    if esc_mode == Q_ESC_NONE {
        let mut end = find_bytes(&src[body_pos..], close_delim)
            .map(|idx| body_pos + idx + clen)
            .unwrap_or(n);
        let mut extra = 0;
        while extra < 2 && end < n && src[end] == c0 {
            end += 1;
            extra += 1;
        }
        e.emit(start, end, kind);
        return end;
    }

    let escapes = esc_mode == Q_ESC_BACKSLASH;
    let mut seg_start = start;
    let mut i = body_pos;
    while i < n {
        let c = src[i];
        if c == c0 && src[i..].starts_with(close_delim) {
            let mut end = i + clen;
            let mut extra = 0;
            while extra < 2 && end < n && src[end] == c0 {
                end += 1;
                extra += 1;
            }
            e.emit(seg_start, end, kind);
            return end;
        }
        if c == b'\\' && i + 1 < n {
            if escapes {
                if i > seg_start {
                    e.emit(seg_start, i, kind);
                }
                let esc_end = scan_escape(src_str, i);
                e.emit(i, esc_end, TokenKind::Escape);
                i = esc_end;
                seg_start = i;
                continue;
            }
            i += 2;
            continue;
        }
        i += 1;
    }
    if n > seg_start {
        e.emit(seg_start, n, kind);
    }
    n
}
