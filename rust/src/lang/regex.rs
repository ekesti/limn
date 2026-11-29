use std::sync::OnceLock;

use crate::cursor::{is_digit, is_hex_digit, is_ident_cont, is_ident_start};
use crate::{Emitter, Grammar, TokenKind};

#[inline]
const fn skip_utf8_char(bytes: &[u8], pos: usize) -> usize {
    let mut end = pos + 1;
    while end < bytes.len() && (bytes[end] & 0xc0) == 0x80 {
        end += 1;
    }

    end
}

fn scan_delimited_end(bytes: &[u8], start: usize, open: u8, close: u8) -> Option<usize> {
    let mut j = start + 1;
    while j < bytes.len() && bytes[j] != close && bytes[j] != b'\n' && bytes[j] != open {
        j += 1;
    }
    if j > start + 1 && j < bytes.len() && bytes[j] == close {
        return Some(j + 1);
    }

    None
}

fn regex_escape_end(bytes: &[u8], i: usize) -> usize {
    let n = bytes.len();
    match bytes[i + 1] {
        b'p' | b'P' if i + 2 < n && bytes[i + 2] == b'{' => {
            if let Some(end) = scan_delimited_end(bytes, i + 2, b'{', b'}') {
                return end;
            }
        }
        b'k' if i + 2 < n && bytes[i + 2] == b'<' => {
            if let Some(end) = scan_delimited_end(bytes, i + 2, b'<', b'>') {
                return end;
            }
        }
        b'u' if i + 2 < n && bytes[i + 2] == b'{' => {
            let mut j = i + 3;
            while j < n && is_hex_digit(bytes[j]) {
                j += 1;
            }
            if j > i + 3 && j < n && bytes[j] == b'}' {
                return j + 1;
            }
        }
        b'u' if i + 5 < n
            && is_hex_digit(bytes[i + 2])
            && is_hex_digit(bytes[i + 3])
            && is_hex_digit(bytes[i + 4])
            && is_hex_digit(bytes[i + 5]) =>
        {
            return i + 6;
        }
        b'x' if i + 3 < n && is_hex_digit(bytes[i + 2]) && is_hex_digit(bytes[i + 3]) => {
            return i + 4;
        }
        b'c' if i + 2 < n && bytes[i + 2].is_ascii_alphabetic() => {
            return i + 3;
        }
        _ => {}
    }

    skip_utf8_char(bytes, i + 1)
}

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

fn scan_regex(src: &str, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    while i < n && !e.stopped() {
        match bytes[i] {
            b'\\' => {
                if i + 1 < n {
                    let end = regex_escape_end(bytes, i);
                    e.emit(i, end, TokenKind::Escape);
                    i = end;
                } else {
                    i += 1;
                }
            }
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

/// Returns the regular expression grammar.
#[must_use]
pub fn regex() -> &'static Grammar {
    static REGEX_GRAM: OnceLock<Grammar> = OnceLock::new();
    REGEX_GRAM.get_or_init(|| Grammar::new("regex", &["regexp"], scan_regex))
}

#[cfg(any(feature = "lang-js", feature = "lang-scripting"))]
pub fn try_slash_regex(
    src: &str,
    pos: usize,
    allow_double_slash: bool,
    flags: &[u8],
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
            while end < n && flags.contains(&bytes[end]) {
                end += 1;
            }
            e.emit(pos, pos + 1, TokenKind::Punctuation);
            if close_slash > pos + 1 {
                let g = match e.lookup("regex") {
                    Some(g) => g,
                    None => regex(),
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
