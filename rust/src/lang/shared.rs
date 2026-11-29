use crate::cursor::{find_byte, find_bytes, scan_escape};
use crate::{Emitter, TokenKind, WordGroup, WordTable};

#[allow(dead_code)]
pub const STR_MULTILINE: u8 = 1;
#[allow(dead_code)]
pub const STR_RAW: u8 = 2;
#[allow(dead_code)]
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
    let multiline = (flags & STR_MULTILINE) != 0;
    let raw = (flags & STR_RAW) != 0;
    let escapes = (flags & STR_ESCAPES) != 0;
    let bytes = src.as_bytes();
    let n = bytes.len();

    if raw {
        if close_b.len() == 1 {
            if let Some(idx) = find_byte(&bytes[body_pos..], close_b[0]) {
                let mut end = body_pos + idx + 1;
                if !multiline && let Some(nl) = find_byte(&bytes[body_pos..body_pos + idx], b'\n') {
                    end = body_pos + nl;
                }
                e.emit(start, end, TokenKind::String);
                return end;
            }
        } else if let Some(idx) = find_bytes(&bytes[body_pos..], close_b) {
            let end = body_pos + idx + close_b.len();
            e.emit(start, end, TokenKind::String);
            return end;
        }
        let mut end = n;
        if !multiline && let Some(nl) = find_byte(&bytes[body_pos..], b'\n') {
            end = body_pos + nl;
        }
        e.emit(start, end, TokenKind::String);
        return end;
    }

    let mut i = body_pos;
    let mut seg_start = start;
    while i < n {
        let ch = bytes[i];
        if ch == b'\n' && !multiline {
            e.emit(seg_start, i, TokenKind::String);
            return i;
        }
        if close_b.len() == 1 {
            if ch == close_b[0] {
                i += 1;
                e.emit(seg_start, i, TokenKind::String);
                return i;
            }
        } else if bytes[i..].starts_with(close_b) {
            i += close_b.len();
            e.emit(seg_start, i, TokenKind::String);
            return i;
        }
        if ch == b'\\' {
            let esc_end = scan_escape(src, i);
            if escapes {
                if i > seg_start {
                    e.emit(seg_start, i, TokenKind::String);
                }
                e.emit(i, esc_end, TokenKind::Escape);
                seg_start = esc_end;
            }
            i = esc_end;
            continue;
        }
        i += 1;
    }
    e.emit(seg_start, n, TokenKind::String);
    n
}
