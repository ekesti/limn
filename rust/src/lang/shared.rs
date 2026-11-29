#![allow(dead_code)]

use crate::cursor::{find_byte, find_bytes, is_digit, is_ident_cont, scan_escape};
use crate::{Emitter, TokenKind, WordGroup, WordTable};

pub const STR_MULTILINE: u8 = 1;
pub const STR_RAW: u8 = 2;
pub const STR_ESCAPES: u8 = 4;

pub fn build_word_table(
    keywords: &str,
    types: &str,
    constants: &str,
    case_insensitive: bool,
) -> WordTable {
    let mut groups = Vec::with_capacity(3);
    if !keywords.is_empty() {
        groups.push(WordGroup {
            kind: TokenKind::Keyword,
            words: keywords,
        });
    }
    if !types.is_empty() {
        groups.push(WordGroup {
            kind: TokenKind::Type,
            words: types,
        });
    }
    if !constants.is_empty() {
        groups.push(WordGroup {
            kind: TokenKind::Constant,
            words: constants,
        });
    }
    WordTable::new(case_insensitive, &groups)
}

pub fn scan_string_delim(
    src: &str,
    start: usize,
    body_pos: usize,
    close_b: &[u8],
    flags: u8,
    e: &mut Emitter<'_>,
) -> usize {
    scan_string_kind(
        src,
        start,
        body_pos,
        close_b,
        flags,
        false,
        TokenKind::String,
        e,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn scan_string_kind(
    src: &str,
    start: usize,
    body_pos: usize,
    close_b: &[u8],
    flags: u8,
    doubled_quote: bool,
    kind: TokenKind,
    e: &mut Emitter<'_>,
) -> usize {
    let multiline = (flags & STR_MULTILINE) != 0;
    let raw = (flags & STR_RAW) != 0;
    let escapes = (flags & STR_ESCAPES) != 0;
    let bytes = src.as_bytes();
    let n = bytes.len();

    if raw && !doubled_quote {
        if close_b.len() == 1 {
            if let Some(idx) = find_byte(&bytes[body_pos..], close_b[0]) {
                let mut end = body_pos + idx + 1;
                if !multiline && let Some(nl) = find_byte(&bytes[body_pos..body_pos + idx], b'\n') {
                    end = body_pos + nl;
                }
                e.emit(start, end, kind);
                return end;
            }
        } else if let Some(idx) = find_bytes(&bytes[body_pos..], close_b) {
            let end = body_pos + idx + close_b.len();
            e.emit(start, end, kind);
            return end;
        }
        let mut end = n;
        if !multiline && let Some(nl) = find_byte(&bytes[body_pos..], b'\n') {
            end = body_pos + nl;
        }
        e.emit(start, end, kind);
        return end;
    }

    let mut i = body_pos;
    let mut seg_start = start;
    while i < n {
        let ch = bytes[i];
        if ch == b'\n' && !multiline {
            e.emit(seg_start, i, kind);
            return i;
        }
        if close_b.len() == 1 {
            if ch == close_b[0] {
                if doubled_quote && i + 1 < n && bytes[i + 1] == ch {
                    i += 2;
                    continue;
                }
                i += 1;
                e.emit(seg_start, i, kind);
                return i;
            }
        } else if bytes[i..].starts_with(close_b) {
            i += close_b.len();
            e.emit(seg_start, i, kind);
            return i;
        }
        if !raw && ch == b'\\' {
            let esc_end = scan_escape(src, i);
            if escapes {
                if i > seg_start {
                    e.emit(seg_start, i, kind);
                }
                e.emit(i, esc_end, TokenKind::Escape);
                seg_start = esc_end;
            }
            i = esc_end;
            continue;
        }
        i += 1;
    }
    e.emit(seg_start, n, kind);
    n
}

pub const fn is_hyphen_ident_cont(c: u8) -> bool {
    is_ident_cont(c) || c == b'-'
}

pub fn next_rune_end(src: &str, pos: usize) -> usize {
    let bytes = src.as_bytes();
    if pos >= bytes.len() {
        return bytes.len();
    }
    let b = bytes[pos];
    if b < 0x80 {
        return pos + 1;
    }
    let width = if b < 0xE0 {
        2
    } else if b < 0xF0 {
        3
    } else {
        4
    };
    (pos + width).min(bytes.len())
}

pub const fn is_hex_or_num_byte(c: u8) -> bool {
    c.is_ascii_hexdigit() || matches!(c, b'.' | b'x' | b'X' | b'+' | b'-' | b'_')
}

const fn is_radix_digit(c: u8, hex: bool) -> bool {
    if hex {
        c.is_ascii_hexdigit()
    } else {
        is_digit(c)
    }
}

const fn scan_digit_run(bytes: &[u8], mut i: usize, hex: bool) -> Option<usize> {
    if i >= bytes.len() || !is_radix_digit(bytes[i], hex) {
        return None;
    }
    i += 1;
    while i < bytes.len() {
        let c = bytes[i];
        if is_radix_digit(c, hex) {
            i += 1;
        } else if c == b'_' {
            if i + 1 >= bytes.len() || !is_radix_digit(bytes[i + 1], hex) {
                return None;
            }
            i += 1;
        } else {
            break;
        }
    }
    Some(i)
}

pub const fn looks_like_number(bytes: &[u8]) -> bool {
    if bytes.is_empty() {
        return false;
    }
    let mut i = 0;
    if matches!(bytes[0], b'-' | b'+') {
        i += 1;
        if i >= bytes.len() {
            return false;
        }
    }
    if i + 1 < bytes.len() && bytes[i] == b'0' && matches!(bytes[i + 1], b'x' | b'X') {
        return matches!(scan_digit_run(bytes, i + 2, true), Some(end) if end == bytes.len());
    }
    let Some(mut i) = scan_digit_run(bytes, i, false) else {
        return false;
    };
    if i < bytes.len() && bytes[i] == b'.' {
        let Some(next) = scan_digit_run(bytes, i + 1, false) else {
            return false;
        };
        i = next;
    }
    if i < bytes.len() && matches!(bytes[i], b'e' | b'E') {
        i += 1;
        if i < bytes.len() && matches!(bytes[i], b'+' | b'-') {
            i += 1;
        }
        let Some(next) = scan_digit_run(bytes, i, false) else {
            return false;
        };
        i = next;
    }
    i == bytes.len()
}
