use std::sync::OnceLock;

use super::is_hex_or_num_byte;
use crate::cursor::{Cursor, find_byte, is_digit, is_ident_cont, is_ident_start};
use crate::{Emitter, Grammar, TokenKind};

static JSON_GRAM: OnceLock<Grammar> = OnceLock::new();

fn scan_json_string(
    src: &str,
    start: usize,
    quote: u8,
    expect_key: bool,
    e: &mut Emitter<'_>,
) -> usize {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut end = start + 1;
    let mut has_escape = false;
    while end < n {
        let c = bytes[end];
        if c == b'\\' {
            has_escape = true;
            end += 2;
            continue;
        }
        if c == quote {
            end += 1;
            break;
        }
        if c == b'\n' {
            break;
        }
        end += 1;
    }
    if end > n {
        end = n;
    }

    let mut k = end;
    while k < n && matches!(bytes[k], b' ' | b'\t') {
        k += 1;
    }
    let kind = if expect_key || (k < n && bytes[k] == b':') {
        TokenKind::Property
    } else {
        TokenKind::String
    };

    if !has_escape {
        e.emit(start, end, kind);
        return end;
    }

    let mut seg = start;
    let mut j = start + 1;
    while j + 1 < end || (j < end && bytes[end - 1] != quote) {
        if bytes[j] == b'\\' {
            if j > seg {
                e.emit(seg, j, kind);
            }
            let esc_end = if j + 1 < end && bytes[j + 1] == b'u' {
                (j + 6).min(end)
            } else {
                (j + 2).min(end)
            };
            e.emit(j, esc_end, TokenKind::Escape);
            j = esc_end;
            seg = j;
            continue;
        }
        j += 1;
    }
    if seg < end {
        e.emit(seg, end, kind);
    }
    end
}

fn scan_json(src: &str, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    let mut obj_stack = [false; 64];
    let mut depth: usize = 0;
    let mut expect_key = false;
    while i < n && !e.stopped() {
        let ch = bytes[i];
        if matches!(ch, b' ' | b'\t' | b'\n' | b'\r') {
            i += 1;
            while i < n && matches!(bytes[i], b' ' | b'\t' | b'\n' | b'\r') {
                i += 1;
            }
        } else if ch == b'/' && i + 1 < n && bytes[i + 1] == b'/' {
            let end = match find_byte(&bytes[i + 2..], b'\n') {
                Some(nl) => i + 2 + nl,
                None => n,
            };
            e.emit(i, end, TokenKind::Comment);
            i = end;
        } else if ch == b'/' && i + 1 < n && bytes[i + 1] == b'*' {
            let mut cur = Cursor { src, pos: i + 2 };
            cur.scan_until("*/");
            e.emit(i, cur.pos, TokenKind::Comment);
            i = cur.pos;
        } else if ch == b'"' || ch == b'\'' {
            i = scan_json_string(src, i, ch, expect_key, e);
            expect_key = false;
        } else if ch == b'-' || is_digit(ch) {
            let start = i;
            if ch == b'-' {
                i += 1;
            }
            while i < n && is_hex_or_num_byte(bytes[i]) {
                i += 1;
            }
            if i > start + 1 || is_digit(ch) {
                e.emit(start, i, TokenKind::Number);
            } else {
                e.emit(start, i, TokenKind::Operator);
            }
            expect_key = false;
        } else if matches!(ch, b'{' | b'}' | b'[' | b']' | b':' | b',') {
            e.emit(i, i + 1, TokenKind::Punctuation);
            match ch {
                b'{' => {
                    if depth < obj_stack.len() {
                        obj_stack[depth] = true;
                    }
                    depth += 1;
                    expect_key = true;
                }
                b'[' => {
                    if depth < obj_stack.len() {
                        obj_stack[depth] = false;
                    }
                    depth += 1;
                    expect_key = false;
                }
                b'}' | b']' => {
                    depth = depth.saturating_sub(1);
                    expect_key = false;
                }
                b':' => {
                    expect_key = false;
                }
                b',' => {
                    expect_key = depth > 0 && depth <= obj_stack.len() && obj_stack[depth - 1];
                }
                _ => {}
            }
            i += 1;
        } else if is_ident_start(ch) {
            let start = i;
            i += 1;
            while i < n && (is_ident_cont(bytes[i]) || bytes[i] == b'-') {
                i += 1;
            }
            let w = &bytes[start..i];
            let mut k = i;
            while k < n && matches!(bytes[k], b' ' | b'\t') {
                k += 1;
            }
            if k < n && bytes[k] == b':' {
                e.emit(start, i, TokenKind::Property);
            } else if matches!(w, b"true" | b"false" | b"null" | b"Infinity" | b"NaN") {
                e.emit(start, i, TokenKind::Constant);
            } else if expect_key {
                e.emit(start, i, TokenKind::Property);
            }
            expect_key = false;
        } else {
            i += 1;
        }
    }
}

/// Returns the JSON / JSONC / JSON5 grammar.
#[must_use]
pub fn json() -> &'static Grammar {
    JSON_GRAM
        .get_or_init(|| Grammar::new("json", &["jsonc", "json5", "jsonl", "ndjson"], scan_json))
}
