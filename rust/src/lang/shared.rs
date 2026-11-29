#[cfg(any(
    feature = "lang-js",
    feature = "lang-scripting",
    feature = "lang-shell"
))]
use std::sync::OnceLock;

#[cfg(any(
    feature = "lang-js",
    feature = "lang-scripting",
    feature = "lang-shell"
))]
use crate::Grammar;
#[cfg(any(
    feature = "lang-clike",
    feature = "lang-data",
    feature = "lang-js",
    feature = "lang-scripting"
))]
use crate::cursor::{find_byte, find_bytes, scan_escape};
#[cfg(any(
    feature = "lang-js",
    feature = "lang-scripting",
    feature = "lang-shell"
))]
use crate::cursor::{is_digit, is_hex_digit, is_ident_cont, is_ident_start};
use crate::{Emitter, TokenKind};
#[cfg(any(
    feature = "lang-clike",
    feature = "lang-data",
    feature = "lang-js",
    feature = "lang-scripting"
))]
use crate::{WordGroup, WordTable};

#[cfg(any(
    feature = "lang-clike",
    feature = "lang-data",
    feature = "lang-js",
    feature = "lang-scripting"
))]
#[allow(dead_code)]
pub const STR_MULTILINE: u8 = 1;
#[cfg(any(
    feature = "lang-clike",
    feature = "lang-data",
    feature = "lang-js",
    feature = "lang-scripting"
))]
#[allow(dead_code)]
pub const STR_RAW: u8 = 2;
#[cfg(any(
    feature = "lang-clike",
    feature = "lang-data",
    feature = "lang-js",
    feature = "lang-scripting"
))]
#[allow(dead_code)]
pub const STR_ESCAPES: u8 = 4;

#[cfg(any(
    feature = "lang-clike",
    feature = "lang-data",
    feature = "lang-js",
    feature = "lang-scripting"
))]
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

#[cfg(any(
    feature = "lang-clike",
    feature = "lang-data",
    feature = "lang-js",
    feature = "lang-scripting"
))]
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

#[cfg(any(
    feature = "lang-js",
    feature = "lang-scripting",
    feature = "lang-shell"
))]
#[inline]
const fn skip_utf8_char(bytes: &[u8], pos: usize) -> usize {
    let mut end = pos + 1;
    while end < bytes.len() && (bytes[end] & 0xc0) == 0x80 {
        end += 1;
    }
    end
}

#[cfg(any(
    feature = "lang-js",
    feature = "lang-scripting",
    feature = "lang-shell"
))]
fn scan_regex_escape(bytes: &[u8], i: usize, e: &mut Emitter<'_>) -> usize {
    let n = bytes.len();
    if i + 1 >= n {
        return i + 1;
    }
    match bytes[i + 1] {
        b'p' | b'P' if i + 2 < n && bytes[i + 2] == b'{' => {
            let mut j = i + 3;
            while j < n && !matches!(bytes[j], b'}' | b'\n' | b'{') {
                j += 1;
            }
            if j > i + 3 && j < n && bytes[j] == b'}' {
                e.emit(i, j + 1, TokenKind::Escape);
                return j + 1;
            }
        }
        b'k' if i + 2 < n && bytes[i + 2] == b'<' => {
            let mut j = i + 3;
            while j < n && !matches!(bytes[j], b'>' | b'\n' | b'<') {
                j += 1;
            }
            if j > i + 3 && j < n && bytes[j] == b'>' {
                e.emit(i, j + 1, TokenKind::Escape);
                return j + 1;
            }
        }
        b'u' if i + 2 < n && bytes[i + 2] == b'{' => {
            let mut j = i + 3;
            while j < n && is_hex_digit(bytes[j]) {
                j += 1;
            }
            if j > i + 3 && j < n && bytes[j] == b'}' {
                e.emit(i, j + 1, TokenKind::Escape);
                return j + 1;
            }
        }
        b'u' if i + 5 < n
            && is_hex_digit(bytes[i + 2])
            && is_hex_digit(bytes[i + 3])
            && is_hex_digit(bytes[i + 4])
            && is_hex_digit(bytes[i + 5]) =>
        {
            e.emit(i, i + 6, TokenKind::Escape);
            return i + 6;
        }
        b'x' if i + 3 < n && is_hex_digit(bytes[i + 2]) && is_hex_digit(bytes[i + 3]) => {
            e.emit(i, i + 4, TokenKind::Escape);
            return i + 4;
        }
        b'c' if i + 2 < n && bytes[i + 2].is_ascii_alphabetic() => {
            e.emit(i, i + 3, TokenKind::Escape);
            return i + 3;
        }
        _ => {}
    }
    let end = skip_utf8_char(bytes, i + 1);
    e.emit(i, end, TokenKind::Escape);
    end
}

#[cfg(any(
    feature = "lang-js",
    feature = "lang-scripting",
    feature = "lang-shell"
))]
fn scan_regex_group_intro(bytes: &[u8], i: usize, e: &mut Emitter<'_>) -> usize {
    let n = bytes.len();
    if i >= n || bytes[i] != b'?' {
        return i;
    }
    if i + 2 < n && bytes[i + 1] == b'<' && matches!(bytes[i + 2], b'=' | b'!') {
        e.emit(i, i + 3, TokenKind::Operator);
        return i + 3;
    }
    let name_start = if i + 1 < n && bytes[i + 1] == b'<' {
        Some(i + 2)
    } else if i + 2 < n && bytes[i + 1] == b'P' && bytes[i + 2] == b'<' {
        Some(i + 3)
    } else {
        None
    };
    if let Some(ns) = name_start
        && ns < n
        && is_ident_start(bytes[ns])
    {
        let mut name_end = ns + 1;
        while name_end < n && is_ident_cont(bytes[name_end]) {
            name_end += 1;
        }
        if name_end < n && bytes[name_end] == b'>' {
            e.emit(i, ns, TokenKind::Operator);
            e.emit(ns, name_end, TokenKind::Variable);
            e.emit(name_end, name_end + 1, TokenKind::Operator);
            return name_end + 1;
        }
    }
    if i + 1 < n && matches!(bytes[i + 1], b':' | b'=' | b'!' | b'>') {
        e.emit(i, i + 2, TokenKind::Operator);
        return i + 2;
    }
    let mut j = i + 1;
    while j < n && (bytes[j].is_ascii_alphabetic() || bytes[j] == b'-') {
        j += 1;
    }
    if j > i + 1 && j < n && matches!(bytes[j], b':' | b')') {
        e.emit(i, i + 1, TokenKind::Operator);
        e.emit(i + 1, j, TokenKind::Keyword);
        if bytes[j] == b':' {
            e.emit(j, j + 1, TokenKind::Operator);
            return j + 1;
        }
        return j;
    }
    i
}

#[cfg(any(
    feature = "lang-js",
    feature = "lang-scripting",
    feature = "lang-shell"
))]
pub fn scan_regex(src: &str, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    while i < n && !e.stopped() {
        match bytes[i] {
            b'\\' => i = scan_regex_escape(bytes, i, e),
            b'[' => {
                let s = i;
                i += 1;
                if i < n && bytes[i] == b'^' {
                    i += 1;
                }
                if i < n && bytes[i] == b']' {
                    i += 1;
                }
                while i < n && bytes[i] != b']' {
                    if bytes[i] == b'\\' && i + 1 < n {
                        i = skip_utf8_char(bytes, i + 1);
                        continue;
                    }
                    i += 1;
                }
                if i < n && bytes[i] == b']' {
                    i += 1;
                }
                e.emit(s, i, TokenKind::Type);
            }
            b'(' => {
                e.emit(i, i + 1, TokenKind::Punctuation);
                i = scan_regex_group_intro(bytes, i + 1, e);
            }
            b')' | b'|' => {
                e.emit(i, i + 1, TokenKind::Punctuation);
                i += 1;
            }
            b'*' | b'+' | b'?' | b'^' | b'$' => {
                e.emit(i, i + 1, TokenKind::Operator);
                i += 1;
            }
            b'{' => {
                let s = i;
                i += 1;
                let mut has_digit = false;
                while i < n && (is_digit(bytes[i]) || bytes[i] == b',') {
                    if is_digit(bytes[i]) {
                        has_digit = true;
                    }
                    i += 1;
                }
                if has_digit && i < n && bytes[i] == b'}' {
                    e.emit(s, i + 1, TokenKind::Operator);
                    i += 1;
                }
            }
            _ => i += 1,
        }
    }
}

#[cfg(any(
    feature = "lang-js",
    feature = "lang-scripting",
    feature = "lang-shell"
))]
pub fn regex_grammar() -> &'static Grammar {
    static REGEX_GRAM: OnceLock<Grammar> = OnceLock::new();
    REGEX_GRAM.get_or_init(|| Grammar::new("regex", &["regexp"], scan_regex))
}

#[cfg(any(feature = "lang-js", feature = "lang-scripting"))]
pub fn try_slash_regex(
    src: &str,
    pos: usize,
    allow_double_slash: bool,
    is_flag: fn(u8) -> bool,
    e: &mut Emitter<'_>,
) -> Option<usize> {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = pos + 1;
    if i >= n || bytes[i] == b'\n' {
        return None;
    }
    if !allow_double_slash && matches!(bytes[i], b'/' | b'*') {
        return None;
    }
    let mut in_class = false;
    while i < n {
        let ch = bytes[i];
        if ch == b'\n' {
            return None;
        }
        if ch == b'\\' {
            if i + 1 >= n {
                return None;
            }
            i = skip_utf8_char(bytes, i + 1);
            continue;
        }
        if ch == b'[' {
            in_class = true;
            i += 1;
            continue;
        }
        if ch == b']' {
            in_class = false;
            i += 1;
            continue;
        }
        if ch == b'/' && !in_class {
            let close_slash = i;
            let mut end = close_slash + 1;
            while end < n && is_flag(bytes[end]) {
                end += 1;
            }
            e.emit(pos, pos + 1, TokenKind::Punctuation);
            if close_slash > pos + 1 {
                let g = match e.lookup("regex") {
                    Some(g) => g,
                    None => regex_grammar(),
                };
                e.embed(src, pos + 1, close_slash, Some(g), TokenKind::String);
            }
            e.emit(close_slash, close_slash + 1, TokenKind::Punctuation);
            if end > close_slash + 1 {
                e.emit(close_slash + 1, end, TokenKind::Keyword);
            }
            return Some(end);
        }
        i += 1;
    }
    None
}
