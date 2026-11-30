use super::{
    QF_COLON_KEY, QF_DOUBLED_QUOTE, QF_ESCAPES, QF_HAS_PREFIX, QF_MULTILINE, QF_PREFIX_FOLD,
    QF_RAW, QF_TRIPLE, VMRule, VMTrans, find_nl, match_prefix, skip_hspace,
};
use crate::cursor::{find_byte, find_bytes, scan_escape};
use crate::{Emitter, TokenKind};

#[inline]
pub(super) fn quoted_colon_kind(src: &[u8], end: usize, base: TokenKind) -> TokenKind {
    let k = skip_hspace(src, end);
    if k < src.len() && src[k] == b':' {
        TokenKind::Property
    } else {
        base
    }
}

pub(super) fn exec_quoted(
    src_str: &str,
    pos: usize,
    r: &VMRule,
    e: &mut Emitter<'_>,
) -> Option<(usize, VMTrans)> {
    let src = src_str.as_bytes();
    let n = src.len();
    let sub = r.sub8;
    let q = r.quote_byte;
    let mut body_pos = pos + 1;
    if sub & QF_HAS_PREFIX != 0 {
        if !match_prefix(src, pos, r.open, sub & QF_PREFIX_FOLD != 0) {
            return None;
        }
        let q_pos = pos + r.open.len();
        if q_pos >= n || src[q_pos] != q {
            return None;
        }
        body_pos = q_pos + 1;
    }

    let multiline = sub & QF_MULTILINE != 0;
    let raw = sub & QF_RAW != 0;
    let escapes = sub & QF_ESCAPES != 0;

    if sub & QF_TRIPLE != 0 {
        if body_pos + 1 >= n || src[body_pos] != q || src[body_pos + 1] != q {
            return None;
        }
        let close_seq = &src[body_pos - 1..body_pos + 2];
        let end = scan_triple_quoted(
            src_str,
            pos,
            body_pos + 2,
            close_seq,
            raw,
            escapes,
            r.emit,
            e,
        );
        return Some((end, r.trans));
    }

    if sub & QF_DOUBLED_QUOTE != 0 {
        let end = scan_doubled_quoted(src, pos, body_pos, q, multiline, escapes, r.emit, e);
        return Some((end, r.trans));
    }

    if raw {
        let end = scan_raw_quoted(src, body_pos, q, multiline);
        let kind = if sub & QF_COLON_KEY != 0 {
            quoted_colon_kind(src, end, r.emit)
        } else {
            r.emit
        };
        e.emit(pos, end, kind);
        return Some((end, r.trans));
    }

    let end = scan_quoted_non_raw(
        src_str,
        pos,
        body_pos,
        q,
        multiline,
        escapes,
        sub & QF_COLON_KEY != 0,
        r.emit,
        e,
    );
    Some((end, r.trans))
}

#[allow(clippy::too_many_arguments)]
fn scan_doubled_quoted(
    src: &[u8],
    start: usize,
    body_pos: usize,
    q: u8,
    multiline: bool,
    escapes: bool,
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
                if escapes {
                    if i > seg_start {
                        e.emit(seg_start, i, kind);
                    }
                    e.emit(i, i + 2, TokenKind::Escape);
                    i += 2;
                    seg_start = i;
                    continue;
                }
                i += 2;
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
pub(super) fn scan_raw_quoted(src: &[u8], body_pos: usize, q: u8, multiline: bool) -> usize {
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

pub(super) fn scan_quoted_esc_tail(
    src_str: &str,
    start: usize,
    esc_pos: usize,
    q: u8,
    multiline: bool,
    kind: TokenKind,
    e: &mut Emitter<'_>,
) -> usize {
    let src = src_str.as_bytes();
    let n = src.len();
    let mut seg_start = start;
    let mut j = esc_pos;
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
            if j > seg_start {
                e.emit(seg_start, j, kind);
            }
            let esc_end = scan_escape(src_str, j);
            e.emit(j, esc_end, TokenKind::Escape);
            j = esc_end;
            seg_start = j;
            continue;
        }
        j += 1;
    }
    if n > seg_start {
        e.emit(seg_start, n, kind);
    }
    n
}

#[allow(clippy::too_many_arguments)]
pub(super) fn scan_quoted_non_raw(
    src_str: &str,
    pos: usize,
    scan_start: usize,
    q: u8,
    multiline: bool,
    escapes: bool,
    colon_key: bool,
    emit: TokenKind,
    e: &mut Emitter<'_>,
) -> usize {
    let src = src_str.as_bytes();
    let n = src.len();
    let mut i = scan_start;
    let mut has_esc = false;
    while i < n {
        let c = src[i];
        if c == q {
            i += 1;
            break;
        }
        if c == b'\n' && !multiline {
            break;
        }
        if c == b'\\' && i + 1 < n {
            if escapes {
                has_esc = true;
                i = scan_escape(src_str, i);
            } else {
                i += 2;
            }
            continue;
        }
        i += 1;
    }
    let kind = if colon_key {
        quoted_colon_kind(src, i, emit)
    } else {
        emit
    };
    if !has_esc {
        e.emit(pos, i, kind);
        return i;
    }
    let mut seg_start = pos;
    let mut j = scan_start;
    while j < i {
        let c = src[j];
        if c == q {
            break;
        }
        if c == b'\\' && j + 1 < i {
            if j > seg_start {
                e.emit(seg_start, j, kind);
            }
            let esc_end = scan_escape(src_str, j);
            e.emit(j, esc_end, TokenKind::Escape);
            j = esc_end;
            seg_start = j;
            continue;
        }
        j += 1;
    }
    if i > seg_start {
        e.emit(seg_start, i, kind);
    }
    i
}

#[allow(clippy::too_many_arguments)]
fn scan_triple_quoted(
    src_str: &str,
    start: usize,
    body_pos: usize,
    close_delim: &[u8],
    raw: bool,
    escapes: bool,
    kind: TokenKind,
    e: &mut Emitter<'_>,
) -> usize {
    let src = src_str.as_bytes();
    let n = src.len();
    if raw {
        let end = find_bytes(&src[body_pos..], close_delim)
            .map(|idx| body_pos + idx + close_delim.len())
            .unwrap_or(n);
        e.emit(start, end, kind);
        return end;
    }

    let c0 = close_delim[0];
    let clen = close_delim.len();
    let mut seg_start = start;
    let mut i = body_pos;
    while i < n {
        let c = src[i];
        if c == c0 && src[i..].starts_with(close_delim) {
            let end = i + clen;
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
