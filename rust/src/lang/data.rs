use std::sync::OnceLock;

use crate::cursor::{
    Cursor, emit_comment_with_todo, find_byte, is_digit, is_ident_cont, is_ident_start,
};
use crate::lang::state_helpers::{CodeConfig, CodeFlags, build_code_grammar};
use crate::machine::StateRule;
use crate::{Emitter, Grammar, TokenKind};

static JSON_GRAM: OnceLock<Grammar> = OnceLock::new();
static YAML_GRAM: OnceLock<Grammar> = OnceLock::new();
static TOML_GRAM: OnceLock<Grammar> = OnceLock::new();
static INI_GRAM: OnceLock<Grammar> = OnceLock::new();
static GQL_GRAM: OnceLock<Grammar> = OnceLock::new();

/// Returns the JSON / JSONC / JSON5 grammar.
#[must_use]
pub fn json() -> &'static Grammar {
    JSON_GRAM
        .get_or_init(|| Grammar::new("json", &["jsonc", "json5", "jsonl", "ndjson"], scan_json))
}

fn scan_json(src: &str, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    while i < n && !e.stopped() {
        let ch = bytes[i];
        if matches!(ch, b' ' | b'\t' | b'\n' | b'\r') {
            i += 1;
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
            i = scan_json_string(src, i, ch, e);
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
        } else if matches!(ch, b'{' | b'}' | b'[' | b']' | b':' | b',') {
            e.emit(i, i + 1, TokenKind::Punctuation);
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
            }
        } else {
            i += 1;
        }
    }
}

fn scan_json_string(src: &str, start: usize, quote: u8, e: &mut Emitter<'_>) -> usize {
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
    let kind = if k < n && bytes[k] == b':' {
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

const fn is_hex_or_num_byte(c: u8) -> bool {
    c.is_ascii_hexdigit() || matches!(c, b'.' | b'x' | b'X' | b'+' | b'-' | b'_')
}

/// Returns the YAML grammar.
#[must_use]
pub fn yaml() -> &'static Grammar {
    YAML_GRAM.get_or_init(|| Grammar::new("yaml", &["yml"], scan_yaml))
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

const fn looks_like_number(bytes: &[u8]) -> bool {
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
    if !is_digit(bytes[i]) {
        return false;
    }
    while i < bytes.len() {
        let c = bytes[i];
        if !(is_hex_or_num_byte(c)) {
            return false;
        }
        i += 1;
    }
    true
}

/// Returns the TOML grammar.
#[must_use]
pub fn toml() -> &'static Grammar {
    TOML_GRAM.get_or_init(|| Grammar::new("toml", &[], scan_toml))
}

fn scan_toml(src: &str, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    let mut line_start = true;
    let mut expect_val = false;

    while i < n && !e.stopped() {
        let ch = bytes[i];
        if ch == b'\n' {
            line_start = true;
            expect_val = false;
            i += 1;
        } else if matches!(ch, b' ' | b'\t' | b'\r') {
            i += 1;
        } else if ch == b'#' {
            let end = match find_byte(&bytes[i + 1..], b'\n') {
                Some(nl) => i + 1 + nl,
                None => n,
            };
            emit_comment_with_todo(src, i, end, e);
            i = end;
        } else if line_start && !expect_val && ch == b'[' {
            let mut end = i + 1;
            while end < n && !matches!(bytes[end], b'\n' | b'#') {
                end += 1;
            }
            while end > i && matches!(bytes[end - 1], b' ' | b'\t') {
                end -= 1;
            }
            e.emit(i, end, TokenKind::Section);
            i = end;
            line_start = false;
        } else if ch == b'"' || ch == b'\'' {
            let raw = ch == b'\'';
            let triple = i + 2 < n && bytes[i + 1] == ch && bytes[i + 2] == ch;
            let start = i;
            if triple {
                i += 3;
                let close_seq = &bytes[start..start + 3];
                if let Some(idx) = crate::cursor::find_bytes(&bytes[i..], close_seq) {
                    i += idx + 3;
                } else {
                    i = n;
                }
            } else {
                let mut cur = Cursor { src, pos: i };
                cur.scan_quoted(ch, false, raw);
                i = cur.pos;
            }
            let kind = if expect_val {
                TokenKind::String
            } else {
                TokenKind::Property
            };
            e.emit(start, i, kind);
            line_start = false;
        } else if ch == b'=' {
            e.emit(i, i + 1, TokenKind::Operator);
            i += 1;
            expect_val = true;
            line_start = false;
        } else if matches!(ch, b'{' | b'}' | b'[' | b']' | b',' | b'.') {
            e.emit(i, i + 1, TokenKind::Punctuation);
            i += 1;
            line_start = false;
        } else if expect_val && is_digit(ch) {
            let s = i;
            while i < n
                && (bytes[i].is_ascii_hexdigit()
                    || matches!(
                        bytes[i],
                        b'.' | b'_' | b'-' | b':' | b'T' | b'Z' | b'+' | b'x' | b'o' | b'b'
                    ))
            {
                i += 1;
            }
            e.emit(s, i, TokenKind::Number);
            line_start = false;
        } else if expect_val && matches!(ch, b'+' | b'-') && i + 1 < n && is_digit(bytes[i + 1]) {
            let s = i;
            i += 1;
            while i < n && (is_digit(bytes[i]) || matches!(bytes[i], b'.' | b'_' | b'e' | b'E')) {
                i += 1;
            }
            e.emit(s, i, TokenKind::Number);
            line_start = false;
        } else if is_ident_start(ch) || (!expect_val && is_digit(ch)) {
            let s = i;
            i += 1;
            while i < n && (is_ident_cont(bytes[i]) || bytes[i] == b'-') {
                i += 1;
            }
            let w = &bytes[s..i];
            if !expect_val {
                e.emit(s, i, TokenKind::Property);
            } else if matches!(w, b"true" | b"false") {
                e.emit(s, i, TokenKind::Constant);
            } else if matches!(w, b"inf" | b"nan") {
                e.emit(s, i, TokenKind::Number);
            }
            line_start = false;
        } else {
            i += 1;
            line_start = false;
        }
    }
}

/// Returns the INI / conf / dotenv grammar.
#[must_use]
pub fn ini() -> &'static Grammar {
    INI_GRAM.get_or_init(|| {
        Grammar::new(
            "ini",
            &["conf", "cfg", "properties", "dotenv", "env"],
            scan_ini,
        )
    })
}

fn scan_ini(src: &str, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut pos = 0;
    while pos < n && !e.stopped() {
        let nl = find_byte(&bytes[pos..], b'\n');
        let end = match nl {
            Some(idx) => pos + idx,
            None => n,
        };
        let mut i = pos;
        while i < end && matches!(bytes[i], b' ' | b'\t') {
            i += 1;
        }
        if i < end {
            match bytes[i] {
                b'#' | b';' => emit_comment_with_todo(src, i, end, e),
                b'[' => e.emit(i, end, TokenKind::Section),
                _ => {
                    if let Some(eq) = bytes[i..end].iter().position(|&b| matches!(b, b'=' | b':'))
                        && eq > 0
                    {
                        let sep = i + eq;
                        let mut key_end = sep;
                        while key_end > i && matches!(bytes[key_end - 1], b' ' | b'\t') {
                            key_end -= 1;
                        }
                        e.emit(i, key_end, TokenKind::Property);
                        e.emit(sep, sep + 1, TokenKind::Operator);
                        let mut val = sep + 1;
                        while val < end && matches!(bytes[val], b' ' | b'\t') {
                            val += 1;
                        }
                        if val < end {
                            if matches!(bytes[val], b'"' | b'\'') {
                                e.emit(val, end, TokenKind::String);
                            } else {
                                let w = src[val..end].trim();
                                if matches!(w, "true" | "false" | "yes" | "no" | "on" | "off") {
                                    e.emit(val, val + w.len(), TokenKind::Constant);
                                } else if looks_like_number(w.as_bytes()) {
                                    e.emit(val, val + w.len(), TokenKind::Number);
                                } else {
                                    e.emit(val, end, TokenKind::String);
                                }
                            }
                        }
                    }
                }
            }
        }
        if nl.is_none() {
            break;
        }
        pos = end + 1;
    }
}

/// Returns the GraphQL grammar.
#[must_use]
pub fn graphql() -> &'static Grammar {
    GQL_GRAM.get_or_init(|| {
        build_code_grammar(
            "graphql",
            CodeConfig {
                line_comments: &["#"],
                flags: CodeFlags::TODO
                    .with(CodeFlags::TRIPLE_QUOTES)
                    .with(CodeFlags::ESCAPES),
                quotes: "\"",
                keywords: "directive enum extend fragment implements input interface mutation on query repeatable schema subscription type union",
                types: "Boolean Float ID Int String",
                constants: "true false null",
                type_intro_keywords: "type interface input enum union implements",
                extra_rules: Some(|| {
                    vec![
                        StateRule::prefix_ident(b'$', "", TokenKind::Variable),
                        StateRule::prefix_ident(b'@', "", TokenKind::Variable),
                    ]
                }),
                ..CodeConfig::default()
            },
            &["gql"],
        )
    })
}
