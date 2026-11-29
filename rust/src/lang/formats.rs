use std::sync::OnceLock;

use super::shared::{STR_ESCAPES, scan_string_delim};
use super::specs_gen::{LOG_COMMENTS, LOG_CONSTS, LOG_ERRORS, LOG_INSERTS};
use crate::cursor::{find_byte, find_bytes, is_digit, is_ident_cont, is_ident_start, scan_number};
use crate::{Emitter, Grammar, TokenKind, WordGroup, WordTable};

static DIFF_GRAM: OnceLock<Grammar> = OnceLock::new();
static HTTP_GRAM: OnceLock<Grammar> = OnceLock::new();
static LOG_GRAM: OnceLock<Grammar> = OnceLock::new();
static PLAIN_GRAM: OnceLock<Grammar> = OnceLock::new();

const LOG_UNITS: &[&str] = &["ms", "us", "ns", "kb", "mb", "gb", "s", "m", "h"];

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
                    let g = e.lookup("json");
                    e.embed(src, body_start, n, g, TokenKind::Plain);
                } else if trimmed.starts_with("<!DOCTYPE") || trimmed.starts_with("<html") {
                    let g = e.lookup("html");
                    e.embed(src, body_start, n, g, TokenKind::Plain);
                } else if trimmed.starts_with('<') {
                    let g = e.lookup("xml");
                    e.embed(src, body_start, n, g, TokenKind::Plain);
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

/// Returns the plain-text fallback grammar.
#[must_use]
pub fn plain() -> &'static Grammar {
    PLAIN_GRAM.get_or_init(|| Grammar::new("plain", &["text", "txt"], |_, _| {}))
}

const fn is_two_digits(bytes: &[u8], pos: usize) -> bool {
    pos + 2 <= bytes.len() && is_digit(bytes[pos]) && is_digit(bytes[pos + 1])
}

const fn match_log_time(bytes: &[u8], pos: usize) -> usize {
    if pos + 8 > bytes.len()
        || !is_two_digits(bytes, pos)
        || bytes[pos + 2] != b':'
        || !is_two_digits(bytes, pos + 3)
        || bytes[pos + 5] != b':'
        || !is_two_digits(bytes, pos + 6)
    {
        return 0;
    }
    let mut end = pos + 8;
    if end < bytes.len() && (is_digit(bytes[end]) || bytes[end] == b':') {
        return 0;
    }
    if end + 1 < bytes.len() && bytes[end] == b'.' && is_digit(bytes[end + 1]) {
        end += 2;
        while end < bytes.len() && is_digit(bytes[end]) {
            end += 1;
        }
    }
    end
}

const fn match_log_timestamp(bytes: &[u8], pos: usize) -> usize {
    if pos > 0 && is_digit(bytes[pos - 1]) {
        return 0;
    }
    let n = bytes.len();
    if pos + 10 <= n
        && is_two_digits(bytes, pos)
        && is_two_digits(bytes, pos + 2)
        && bytes[pos + 4] == b'-'
        && is_two_digits(bytes, pos + 5)
        && bytes[pos + 7] == b'-'
        && is_two_digits(bytes, pos + 8)
        && (pos + 10 == n || (bytes[pos + 10] != b'-' && !is_digit(bytes[pos + 10])))
    {
        let mut end = pos + 10;
        if end + 9 <= n && matches!(bytes[end], b'T' | b' ') {
            let t_end = match_log_time(bytes, end + 1);
            if t_end > 0 {
                end = t_end;
                if end < n && bytes[end] == b'Z' {
                    end += 1;
                } else if end + 6 <= n
                    && matches!(bytes[end], b'+' | b'-')
                    && is_two_digits(bytes, end + 1)
                    && bytes[end + 3] == b':'
                    && is_two_digits(bytes, end + 4)
                {
                    end += 6;
                }
            }
        }
        return end;
    }
    match_log_time(bytes, pos)
}

const fn is_log_ident_cont(c: u8) -> bool {
    is_ident_cont(c) || c == b'.' || c == b'-'
}

fn scan_log(src: &str, words: &WordTable, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    while i < n && !e.stopped() {
        let ch = bytes[i];
        if ch == b'h' && (bytes[i..].starts_with(b"http://") || bytes[i..].starts_with(b"https://"))
        {
            let mut end = i;
            while end < n {
                let c = bytes[end];
                if matches!(
                    c,
                    b' ' | b'\t'
                        | b'\n'
                        | b'\r'
                        | b'"'
                        | b'\''
                        | b'<'
                        | b'>'
                        | b')'
                        | b']'
                        | b'}'
                        | b','
                ) {
                    break;
                }
                end += 1;
            }
            e.emit(i, end, TokenKind::String);
            i = end;
        } else if ch == b'"' || ch == b'\'' {
            i = scan_string_delim(src, i, i + 1, &bytes[i..=i], STR_ESCAPES, e);
        } else if is_digit(ch) {
            let ts_end = match_log_timestamp(bytes, i);
            if ts_end > 0 {
                e.emit(i, ts_end, TokenKind::Comment);
                i = ts_end;
                continue;
            }
            if i + 1 < n && matches!(bytes[i + 1], b'x' | b'X') {
                let end = scan_number(src, i);
                e.emit(i, end, TokenKind::Number);
                i = end;
                continue;
            }
            let mut end = i + 1;
            while end < n && (is_digit(bytes[end]) || matches!(bytes[end], b'.' | b':')) {
                end += 1;
            }
            while end > i && matches!(bytes[end - 1], b'.' | b':') {
                end -= 1;
            }
            if end < n && bytes[end] == b'%' {
                end += 1;
            } else {
                for &u in LOG_UNITS {
                    if bytes[end..].starts_with(u.as_bytes())
                        && (end + u.len() >= n || !is_ident_cont(bytes[end + u.len()]))
                    {
                        end += u.len();
                        break;
                    }
                }
            }
            e.emit(i, end, TokenKind::Number);
            i = end;
        } else if is_ident_start(ch) {
            let mut end = i + 1;
            while end < n && is_log_ident_cont(bytes[end]) {
                end += 1;
            }
            if end >= n || bytes[end] != b'=' {
                while end > i + 1 && matches!(bytes[end - 1], b'.' | b'-') {
                    end -= 1;
                }
            }
            if end < n && bytes[end] == b'=' {
                e.emit(i, end, TokenKind::Property);
            } else {
                let kind = words.lookup(&src[i..end]);
                if kind != TokenKind::Plain {
                    e.emit(i, end, kind);
                }
            }
            i = end;
        } else if matches!(
            ch,
            b'[' | b']' | b'(' | b')' | b'{' | b'}' | b',' | b';' | b':'
        ) {
            e.emit(i, i + 1, TokenKind::Punctuation);
            i += 1;
        } else if matches!(ch, b'=' | b'-' | b'>') {
            e.emit(i, i + 1, TokenKind::Operator);
            i += 1;
        } else {
            i += 1;
        }
    }
}

/// Returns the structured/plain log grammar.
#[must_use]
pub fn log() -> &'static Grammar {
    LOG_GRAM.get_or_init(|| {
        let words = WordTable::new(
            true,
            &[
                WordGroup {
                    kind: TokenKind::Error,
                    words: LOG_ERRORS,
                },
                WordGroup {
                    kind: TokenKind::Constant,
                    words: LOG_CONSTS,
                },
                WordGroup {
                    kind: TokenKind::Inserted,
                    words: LOG_INSERTS,
                },
                WordGroup {
                    kind: TokenKind::Comment,
                    words: LOG_COMMENTS,
                },
            ],
        );
        Grammar::new("log", &["logs"], move |src, e| scan_log(src, &words, e))
    })
}
