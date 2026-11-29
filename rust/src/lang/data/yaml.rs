use std::sync::OnceLock;

use super::looks_like_number;
use crate::cursor::{Cursor, emit_comment_with_todo, find_byte};
use crate::{Emitter, Grammar, TokenKind};

static YAML_GRAM: OnceLock<Grammar> = OnceLock::new();

fn find_yaml_key_colon(bytes: &[u8], start: usize, end: usize) -> Option<usize> {
    for i in start..end {
        if bytes[i] == b'#' && i > start && bytes[i - 1] == b' ' {
            return None;
        }
        if bytes[i] == b':' && (i + 1 == end || matches!(bytes[i + 1], b' ' | b'\t')) {
            return Some(i);
        }
    }
    None
}

fn scan_yaml_value(src: &str, start: usize, end: usize, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let mut i = start;
    while i < end && !e.stopped() {
        let ch = bytes[i];
        if matches!(ch, b' ' | b'\t') {
            i += 1;
        } else if ch == b'#' && (i == start || matches!(bytes[i - 1], b' ' | b'\t')) {
            emit_comment_with_todo(src, i, end, e);
            return;
        } else if ch == b'"' || ch == b'\'' {
            let mut cur = Cursor {
                src: &src[..end],
                pos: i,
            };
            cur.scan_quoted(ch, false, ch == b'\'');
            let mut k = cur.pos;
            while k < end && matches!(bytes[k], b' ' | b'\t') {
                k += 1;
            }
            if k < end && bytes[k] == b':' && (k + 1 == end || bytes[k + 1] == b' ') {
                e.emit(i, cur.pos, TokenKind::Property);
            } else {
                e.emit(i, cur.pos, TokenKind::String);
            }
            i = cur.pos;
        } else if ch == b'&' || ch == b'*' {
            let s = i;
            i += 1;
            while i < end && !matches!(bytes[i], b' ' | b'\t' | b',' | b']' | b'}') {
                i += 1;
            }
            e.emit(s, i, TokenKind::Variable);
        } else if ch == b'!' && i + 1 < end {
            let s = i;
            i += 1;
            while i < end && !matches!(bytes[i], b' ' | b'\t') {
                i += 1;
            }
            e.emit(s, i, TokenKind::Type);
        } else if matches!(ch, b'[' | b']' | b'{' | b'}' | b',' | b':') {
            e.emit(i, i + 1, TokenKind::Punctuation);
            i += 1;
        } else if ch == b'|' || ch == b'>' {
            if i == start || bytes[i - 1] == b' ' {
                e.emit(i, i + 1, TokenKind::Operator);
            }
            i += 1;
        } else {
            let s = i;
            while i < end && !matches!(bytes[i], b' ' | b'\t' | b',' | b']' | b'}') {
                if bytes[i] == b'#' && bytes[i - 1] == b' ' {
                    break;
                }
                i += 1;
            }
            let w = &bytes[s..i];
            if matches!(
                w,
                b"true"
                    | b"false"
                    | b"yes"
                    | b"no"
                    | b"on"
                    | b"off"
                    | b"null"
                    | b"~"
                    | b"True"
                    | b"False"
                    | b"Null"
                    | b"TRUE"
                    | b"FALSE"
                    | b"NULL"
            ) {
                e.emit(s, i, TokenKind::Constant);
            } else if looks_like_number(w) {
                e.emit(s, i, TokenKind::Number);
            } else {
                e.emit(s, i, TokenKind::String);
            }
        }
    }
}

fn scan_yaml_line(src: &str, start: usize, end: usize, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let mut i = start;
    while i < end && matches!(bytes[i], b' ' | b'\t') {
        i += 1;
    }
    if i >= end {
        return;
    }
    if bytes[i] == b'#' {
        emit_comment_with_todo(src, i, end, e);
        return;
    }
    if i == start && (bytes[i..end].starts_with(b"---") || bytes[i..end].starts_with(b"...")) {
        let rest = i + 3;
        if rest == end || bytes[rest] == b' ' {
            e.emit(i, rest, TokenKind::Section);
            if rest < end {
                scan_yaml_value(src, rest, end, e);
            }
            return;
        }
    }
    if bytes[i] == b'-' && (i + 1 == end || bytes[i + 1] == b' ') {
        e.emit(i, i + 1, TokenKind::Operator);
        i += 1;
        while i < end && matches!(bytes[i], b' ' | b'\t') {
            i += 1;
        }
        if i >= end {
            return;
        }
    }

    if !matches!(bytes[i], b'"' | b'\'' | b'[' | b'{')
        && let Some(colon) = find_yaml_key_colon(bytes, i, end)
    {
        let mut key_end = colon;
        while key_end > i && matches!(bytes[key_end - 1], b' ' | b'\t') {
            key_end -= 1;
        }
        if key_end > i {
            e.emit(i, key_end, TokenKind::Property);
        }
        e.emit(colon, colon + 1, TokenKind::Punctuation);
        scan_yaml_value(src, colon + 1, end, e);
        return;
    }

    scan_yaml_value(src, i, end, e);
}

fn scan_yaml(src: &str, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut pos = 0;
    while pos < n && !e.stopped() {
        let nl = find_byte(&bytes[pos..], b'\n');
        let line_end = match nl {
            Some(idx) => pos + idx,
            None => n,
        };
        scan_yaml_line(src, pos, line_end, e);
        if nl.is_none() {
            break;
        }
        pos = line_end + 1;
    }
}

/// Returns the YAML grammar.
#[must_use]
pub fn yaml() -> &'static Grammar {
    YAML_GRAM.get_or_init(|| Grammar::new("yaml", &["yml"], scan_yaml))
}
