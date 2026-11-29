use std::sync::OnceLock;

use super::looks_like_number;
use crate::cursor::{
    Cursor, emit_comment_with_todo, find_byte, find_bytes, is_digit, is_ident_cont, is_ident_start,
};
use crate::lang::code::{define_code_lang, try_prefix_ident};
use crate::{Emitter, Grammar, TokenKind};

static TOML_GRAM: OnceLock<Grammar> = OnceLock::new();
static INI_GRAM: OnceLock<Grammar> = OnceLock::new();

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
                if let Some(idx) = find_bytes(&bytes[i..], close_seq) {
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

/// Returns the TOML grammar.
#[must_use]
pub fn toml() -> &'static Grammar {
    TOML_GRAM.get_or_init(|| Grammar::new("toml", &[], scan_toml))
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

define_code_lang! {
    /// Returns the GraphQL grammar.
    graphql(aliases: &["gql"]) {
        keywords: "directive enum extend fragment implements input interface mutation on query repeatable schema subscription type union",
        types: "Boolean Float ID Int String",
        constants: "true false null",
        type_after_keywords: "type interface input enum union implements",

        line_comments: &["#"],
        quotes: "\"",
        triple_quotes: true,
        string_escapes: true,
        custom_lead_bytes: b"$@",

        fn scan_custom(src: &str, pos: usize, _line_start: bool, e: &mut Emitter<'_>) -> Option<usize> {
            try_prefix_ident(src, pos, b"", TokenKind::Variable, e)
        }
    }
}
