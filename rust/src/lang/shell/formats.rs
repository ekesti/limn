use std::sync::OnceLock;

use crate::cursor::{find_byte, find_bytes, is_digit};
use crate::{Emitter, Grammar, TokenKind};

static DIFF_GRAM: OnceLock<Grammar> = OnceLock::new();
static HTTP_GRAM: OnceLock<Grammar> = OnceLock::new();
static REGEX_GRAM: OnceLock<Grammar> = OnceLock::new();
static PLAIN_GRAM: OnceLock<Grammar> = OnceLock::new();

fn json_opt() -> Option<&'static Grammar> {
    #[cfg(feature = "lang-data")]
    {
        Some(crate::lang::data::json())
    }
    #[cfg(not(feature = "lang-data"))]
    {
        None
    }
}

fn html_opt() -> Option<&'static Grammar> {
    #[cfg(feature = "lang-markup")]
    {
        Some(crate::lang::markup::html())
    }
    #[cfg(not(feature = "lang-markup"))]
    {
        None
    }
}

fn xml_opt() -> Option<&'static Grammar> {
    #[cfg(feature = "lang-markup")]
    {
        Some(crate::lang::markup::xml())
    }
    #[cfg(not(feature = "lang-markup"))]
    {
        None
    }
}

fn scan_diff(src: &str, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut pos = 0;
    while pos < n && !e.stopped() {
        let nl = find_byte(&bytes[pos..], b'\n');
        let end = match nl {
            Some(idx) => pos + idx,
            None => n,
        };
        let line = &bytes[pos..end];
        if line.starts_with(b"diff ")
            || line.starts_with(b"index ")
            || line.starts_with(b"--- ")
            || line.starts_with(b"+++ ")
        {
            e.emit(pos, end, TokenKind::Section);
        } else if line.starts_with(b"@@ ") {
            if let Some(at) = find_bytes(&line[3..], b" @@") {
                let marker_end = pos + 3 + at + 3;
                e.emit(pos, marker_end, TokenKind::Keyword);
                if marker_end < end {
                    e.emit(marker_end, end, TokenKind::Comment);
                }
            } else {
                e.emit(pos, end, TokenKind::Keyword);
            }
        } else if line.starts_with(b"+") {
            e.emit(pos, end, TokenKind::Inserted);
        } else if line.starts_with(b"-") {
            e.emit(pos, end, TokenKind::Deleted);
        }
        if nl.is_none() {
            break;
        }
        pos = end + 1;
    }
}

fn scan_http(src: &str, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut pos = 0;
    let mut first_line = true;
    while pos < n && !e.stopped() {
        let nl = find_byte(&bytes[pos..], b'\n');
        let end = match nl {
            Some(idx) => pos + idx,
            None => n,
        };
        let line = &src[pos..end];
        if line.trim_end_matches('\r').is_empty() && !first_line {
            if nl.is_some() && end + 1 < n {
                let body_start = end + 1;
                let trimmed = src[body_start..].trim();
                if trimmed.starts_with('{') || trimmed.starts_with('[') {
                    e.embed_grammar(src, body_start, n, json_opt(), TokenKind::Plain);
                } else if trimmed.starts_with("<!DOCTYPE") || trimmed.starts_with("<html") {
                    e.embed_grammar(src, body_start, n, html_opt(), TokenKind::Plain);
                } else if trimmed.starts_with('<') {
                    e.embed_grammar(src, body_start, n, xml_opt(), TokenKind::Plain);
                }
            }
            return;
        }
        if first_line {
            first_line = false;
            if let Some(sp) = find_byte(&bytes[pos..end], b' ')
                && sp > 0
            {
                e.emit(pos, pos + sp, TokenKind::Keyword);
                let rest = pos + sp + 1;
                if let Some(sp2) = find_byte(&bytes[rest..end], b' ')
                    && sp2 > 0
                {
                    e.emit(rest, rest + sp2, TokenKind::String);
                    e.emit(rest + sp2 + 1, end, TokenKind::Constant);
                } else if rest < end {
                    e.emit(rest, end, TokenKind::String);
                }
            }
        } else if let Some(colon) = find_byte(&bytes[pos..end], b':')
            && colon > 0
        {
            e.emit(pos, pos + colon, TokenKind::Property);
            e.emit(pos + colon, pos + colon + 1, TokenKind::Operator);
            let mut v = pos + colon + 1;
            while v < end && matches!(bytes[v], b' ' | b'\t') {
                v += 1;
            }
            if v < end {
                e.emit(v, end, TokenKind::String);
            }
        }
        if nl.is_none() {
            break;
        }
        pos = end + 1;
    }
}

fn scan_regex(src: &str, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    while i < n && !e.stopped() {
        match bytes[i] {
            b'\\' => {
                if i + 1 < n {
                    e.emit(i, i + 2, TokenKind::Escape);
                    i += 2;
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
                        i += 2;
                        continue;
                    }
                    i += 1;
                }
                if i < n && bytes[i] == b']' {
                    i += 1;
                }
                e.emit(s, i, TokenKind::Type);
            }
            b'(' | b')' | b'|' => {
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
                while i < n && (is_digit(bytes[i]) || bytes[i] == b',') {
                    i += 1;
                }
                if i < n && bytes[i] == b'}' {
                    e.emit(s, i + 1, TokenKind::Operator);
                    i += 1;
                }
            }
            _ => i += 1,
        }
    }
}

/// Returns the unified diff / patch grammar.
#[must_use]
pub fn diff() -> &'static Grammar {
    DIFF_GRAM.get_or_init(|| Grammar::new("diff", &["patch"], scan_diff))
}

/// Returns the HTTP request/response grammar (with JSON/XML/HTML body
/// embedding).
#[must_use]
pub fn http() -> &'static Grammar {
    HTTP_GRAM.get_or_init(|| Grammar::new("http", &[], scan_http))
}

/// Returns the regular expression grammar.
#[must_use]
pub fn regex() -> &'static Grammar {
    REGEX_GRAM.get_or_init(|| Grammar::new("regex", &["regexp"], scan_regex))
}

/// Returns the plain-text fallback grammar.
#[must_use]
pub fn plain() -> &'static Grammar {
    PLAIN_GRAM.get_or_init(|| Grammar::new("plain", &["text", "txt"], |_, _| {}))
}
