use std::sync::OnceLock;

use crate::cursor::{Cursor, find_byte, is_digit, is_ident_cont, is_ident_start};
use crate::{Emitter, Grammar, TokenKind};

static CSS_GRAM: OnceLock<Grammar> = OnceLock::new();
static SCSS_GRAM: OnceLock<Grammar> = OnceLock::new();

const fn is_hex_color(bytes: &[u8]) -> bool {
    if !matches!(bytes.len(), 3 | 4 | 6 | 8) {
        return false;
    }
    let mut i = 0;
    while i < bytes.len() {
        if !bytes[i].is_ascii_hexdigit() {
            return false;
        }
        i += 1;
    }
    true
}

const fn lookahead_css_colon(bytes: &[u8], mut pos: usize) -> bool {
    while pos < bytes.len() && matches!(bytes[pos], b' ' | b'\t') {
        pos += 1;
    }
    pos < bytes.len() && bytes[pos] == b':' && (pos + 1 >= bytes.len() || bytes[pos + 1] != b':')
}

fn scan_stylesheet(src: &str, is_scss: bool, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    let mut brace_depth = 0usize;

    while i < n && !e.stopped() {
        let ch = bytes[i];
        if matches!(ch, b' ' | b'\t' | b'\n' | b'\r') {
            i += 1;
        } else if ch == b'/' && i + 1 < n && bytes[i + 1] == b'*' {
            let mut cur = Cursor { src, pos: i + 2 };
            cur.scan_until("*/");
            e.emit(i, cur.pos, TokenKind::Comment);
            i = cur.pos;
        } else if is_scss && ch == b'/' && i + 1 < n && bytes[i + 1] == b'/' {
            let end = match find_byte(&bytes[i + 2..], b'\n') {
                Some(nl) => i + 2 + nl,
                None => n,
            };
            e.emit(i, end, TokenKind::Comment);
            i = end;
        } else if ch == b'"' || ch == b'\'' {
            let mut cur = Cursor { src, pos: i };
            cur.scan_quoted(ch, false, false);
            e.emit(i, cur.pos, TokenKind::String);
            i = cur.pos;
        } else if ch == b'@' {
            let s = i;
            i += 1;
            while i < n && (is_ident_cont(bytes[i]) || bytes[i] == b'-') {
                i += 1;
            }
            e.emit(s, i, TokenKind::Keyword);
        } else if is_scss && ch == b'$' {
            let s = i;
            i += 1;
            while i < n && (is_ident_cont(bytes[i]) || bytes[i] == b'-') {
                i += 1;
            }
            e.emit(s, i, TokenKind::Variable);
        } else if ch == b'#' {
            let s = i;
            i += 1;
            while i < n && (is_ident_cont(bytes[i]) || bytes[i] == b'-') {
                i += 1;
            }
            if brace_depth > 0 && is_hex_color(&bytes[s + 1..i]) {
                e.emit(s, i, TokenKind::Number);
            } else {
                e.emit(s, i, TokenKind::Type);
            }
        } else if ch == b'{' {
            brace_depth += 1;
            e.emit(i, i + 1, TokenKind::Punctuation);
            i += 1;
        } else if ch == b'}' {
            brace_depth = brace_depth.saturating_sub(1);
            e.emit(i, i + 1, TokenKind::Punctuation);
            i += 1;
        } else if matches!(ch, b'(' | b')' | b'[' | b']' | b',' | b';' | b':') {
            e.emit(i, i + 1, TokenKind::Punctuation);
            i += 1;
        } else if is_digit(ch) || (ch == b'.' && i + 1 < n && is_digit(bytes[i + 1])) {
            let s = i;
            if bytes[i] == b'.' {
                i += 1;
            }
            while i < n && (is_digit(bytes[i]) || bytes[i] == b'.') {
                i += 1;
            }
            while i < n && (bytes[i].is_ascii_lowercase() || bytes[i] == b'%') {
                i += 1;
            }
            e.emit(s, i, TokenKind::Number);
        } else if ch == b'!' && bytes[i..].starts_with(b"!important") {
            e.emit(i, i + 10, TokenKind::Keyword);
            i += 10;
        } else if ch == b'.' && i + 1 < n && (is_ident_start(bytes[i + 1]) || bytes[i + 1] == b'-')
        {
            let s = i;
            i += 1;
            while i < n && (is_ident_cont(bytes[i]) || bytes[i] == b'-') {
                i += 1;
            }
            e.emit(s, i, TokenKind::Type);
        } else if is_ident_start(ch) || ch == b'-' {
            let s = i;
            i += 1;
            while i < n && (is_ident_cont(bytes[i]) || bytes[i] == b'-') {
                i += 1;
            }
            if i < n && bytes[i] == b'(' {
                e.emit(s, i, TokenKind::Func);
            } else if brace_depth > 0 && lookahead_css_colon(bytes, i) {
                e.emit(s, i, TokenKind::Property);
            } else {
                let w = &bytes[s..i];
                if matches!(w, b"inherit" | b"initial" | b"unset" | b"none" | b"auto") {
                    e.emit(s, i, TokenKind::Constant);
                }
            }
        } else {
            i += 1;
        }
    }
}

/// Returns the CSS grammar.
#[must_use]
pub fn css() -> &'static Grammar {
    CSS_GRAM.get_or_init(|| {
        Grammar::new("css", &[], |src, e| {
            scan_stylesheet(src, false, e);
        })
    })
}

/// Returns the SCSS / Sass / Less grammar.
#[must_use]
pub fn scss() -> &'static Grammar {
    SCSS_GRAM.get_or_init(|| {
        Grammar::new("scss", &["sass", "less"], |src, e| {
            scan_stylesheet(src, true, e);
        })
    })
}
