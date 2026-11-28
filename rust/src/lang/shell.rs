use std::sync::OnceLock;

use crate::cursor::{
    Cursor, emit_comment_with_todo, find_byte, find_bytes, is_digit, is_ident_cont, is_ident_start,
};
use crate::{Emitter, Grammar, TokenKind, WordGroup, WordTable};

static BASH_GRAM: OnceLock<Grammar> = OnceLock::new();
static DOCKER_GRAM: OnceLock<Grammar> = OnceLock::new();
static MAKE_GRAM: OnceLock<Grammar> = OnceLock::new();
static DIFF_GRAM: OnceLock<Grammar> = OnceLock::new();
static HTTP_GRAM: OnceLock<Grammar> = OnceLock::new();
static REGEX_GRAM: OnceLock<Grammar> = OnceLock::new();
static PLAIN_GRAM: OnceLock<Grammar> = OnceLock::new();

fn json_opt() -> Option<&'static Grammar> {
    #[cfg(feature = "lang-data")]
    {
        Some(super::data::json())
    }
    #[cfg(not(feature = "lang-data"))]
    {
        None
    }
}

fn html_opt() -> Option<&'static Grammar> {
    #[cfg(feature = "lang-markup")]
    {
        Some(super::markup::html())
    }
    #[cfg(not(feature = "lang-markup"))]
    {
        None
    }
}

fn xml_opt() -> Option<&'static Grammar> {
    #[cfg(feature = "lang-markup")]
    {
        Some(super::markup::xml())
    }
    #[cfg(not(feature = "lang-markup"))]
    {
        None
    }
}

/// Returns the Bash / Shell grammar.
#[must_use]
pub fn bash() -> &'static Grammar {
    BASH_GRAM.get_or_init(|| {
        let words = WordTable::new(
            false,
            &[
                WordGroup {
                    kind: TokenKind::Keyword,
                    words: "case coproc do done elif else esac exit export fi for function if in local readonly return select set then time until while",
                },
                WordGroup {
                    kind: TokenKind::Func,
                    words: "alias awk basename cat cd chmod chown cp curl cut dirname echo env eval exec find grep head jq kill ls mkdir mv printf ps pwd rm sed sleep sort source tail tar tee test touch tr xargs",
                },
                WordGroup {
                    kind: TokenKind::Constant,
                    words: "true false",
                },
            ],
        );
        Grammar::new("bash", &["sh", "shell", "zsh", "fish", "console"], move |src, e| {
            scan_bash(src, &words, e);
        })
    })
}

fn scan_bash(src: &str, words: &WordTable, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    while i < n && !e.stopped() {
        let ch = bytes[i];
        if matches!(ch, b' ' | b'\t' | b'\n' | b'\r') {
            i += 1;
        } else if ch == b'#' && (i == 0 || matches!(bytes[i - 1], b' ' | b'\t' | b'\n' | b';')) {
            let end = match find_byte(&bytes[i + 1..], b'\n') {
                Some(nl) => i + 1 + nl,
                None => n,
            };
            emit_comment_with_todo(src, i, end, e);
            i = end;
        } else if ch == b'\'' {
            let mut cur = Cursor { src, pos: i };
            cur.scan_quoted(b'\'', true, true);
            e.emit(i, cur.pos, TokenKind::String);
            i = cur.pos;
        } else if ch == b'"' {
            i = scan_bash_double_string(src, i, words, e);
        } else if ch == b'$' && i + 1 < n && bytes[i + 1] == b'\'' {
            let mut cur = Cursor { src, pos: i + 1 };
            cur.scan_quoted(b'\'', true, false);
            e.emit(i, cur.pos, TokenKind::String);
            i = cur.pos;
        } else if ch == b'$' {
            i = scan_bash_dollar(src, i, words, e);
        } else if ch == b'-' && i + 1 < n && (is_ident_start(bytes[i + 1]) || bytes[i + 1] == b'-')
        {
            if i == 0 || matches!(bytes[i - 1], b' ' | b'\t') {
                let s = i;
                i += 1;
                while i < n && (is_ident_cont(bytes[i]) || bytes[i] == b'-') {
                    i += 1;
                }
                e.emit(s, i, TokenKind::Property);
                continue;
            }
            e.emit(i, i + 1, TokenKind::Operator);
            i += 1;
        } else if matches!(ch, b'|' | b'&' | b'>' | b'<' | b'=' | b'!') {
            let s = i;
            i += 1;
            while i < n && matches!(bytes[i], b'|' | b'&' | b'>' | b'<' | b'=') {
                i += 1;
            }
            e.emit(s, i, TokenKind::Operator);
        } else if matches!(ch, b'(' | b')' | b'{' | b'}' | b'[' | b']' | b';') {
            e.emit(i, i + 1, TokenKind::Punctuation);
            i += 1;
        } else if is_digit(ch) && (i == 0 || matches!(bytes[i - 1], b' ' | b'\t' | b'=')) {
            let s = i;
            while i < n && is_digit(bytes[i]) {
                i += 1;
            }
            if i == n || !is_ident_cont(bytes[i]) {
                e.emit(s, i, TokenKind::Number);
            }
        } else if is_ident_start(ch) {
            let s = i;
            i += 1;
            while i < n && (is_ident_cont(bytes[i]) || bytes[i] == b'-') {
                i += 1;
            }
            if i < n && bytes[i] == b'=' {
                e.emit(s, i, TokenKind::Variable);
            } else {
                let kind = words.lookup(&src[s..i]);
                if kind != TokenKind::Plain {
                    e.emit(s, i, kind);
                }
            }
        } else {
            i += 1;
        }
    }
}

fn scan_bash_double_string(
    src: &str,
    start: usize,
    words: &WordTable,
    e: &mut Emitter<'_>,
) -> usize {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = start + 1;
    let mut seg = start;
    while i < n {
        let ch = bytes[i];
        if ch == b'"' {
            i += 1;
            e.emit(seg, i, TokenKind::String);
            return i;
        }
        if ch == b'\\' && i + 1 < n {
            if i > seg {
                e.emit(seg, i, TokenKind::String);
            }
            e.emit(i, i + 2, TokenKind::Escape);
            i += 2;
            seg = i;
            continue;
        }
        if ch == b'$' && i + 1 < n {
            if i > seg {
                e.emit(seg, i, TokenKind::String);
            }
            i = scan_bash_dollar(src, i, words, e);
            seg = i;
            continue;
        }
        i += 1;
    }
    e.emit(seg, n, TokenKind::String);
    n
}

fn scan_bash_dollar(src: &str, pos: usize, words: &WordTable, e: &mut Emitter<'_>) -> usize {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if pos + 1 >= n {
        return pos + 1;
    }
    match bytes[pos + 1] {
        b'{' => {
            let mut cur = Cursor { src, pos: pos + 2 };
            cur.scan_balanced(b'{', b'}', false);
            e.emit(pos, cur.pos, TokenKind::Variable);
            cur.pos
        }
        b'(' => {
            e.emit(pos, pos + 2, TokenKind::Punctuation);
            let mut cur = Cursor { src, pos: pos + 2 };
            let closed = cur.scan_balanced(b'(', b')', true);
            let expr_end = if closed { cur.pos - 1 } else { cur.pos };
            e.embed_func(
                src,
                pos + 2,
                expr_end,
                |sub, se| scan_bash(sub, words, se),
                TokenKind::Plain,
            );
            if closed {
                e.emit(expr_end, cur.pos, TokenKind::Punctuation);
            }
            cur.pos
        }
        _ => {
            let mut end = pos + 1;
            let b = bytes[end];
            if matches!(b, b'?' | b'#' | b'@' | b'*' | b'$' | b'!') || is_digit(b) {
                end += 1;
            } else {
                while end < n && is_ident_cont(bytes[end]) {
                    end += 1;
                }
            }
            if end > pos + 1 {
                e.emit(pos, end, TokenKind::Variable);
                end
            } else {
                pos + 1
            }
        }
    }
}

/// Returns the Dockerfile grammar.
#[must_use]
pub fn docker() -> &'static Grammar {
    DOCKER_GRAM.get_or_init(|| {
        let instrs = WordTable::new(
            true,
            &[WordGroup {
                kind: TokenKind::Keyword,
                words: "add arg cmd copy entrypoint env expose from healthcheck label maintainer onbuild run shell stopsignal user volume workdir as",
            }],
        );
        Grammar::new("docker", &["dockerfile"], move |src, e| {
            scan_docker(src, &instrs, e);
        })
    })
}

fn scan_docker(src: &str, instrs: &WordTable, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut pos = 0;
    while pos < n && !e.stopped() {
        let nl = find_byte(&bytes[pos..], b'\n');
        let mut end = match nl {
            Some(idx) => pos + idx,
            None => n,
        };
        while end < n && end > pos && bytes[end - 1] == b'\\' {
            if let Some(next_nl) = find_byte(&bytes[end + 1..], b'\n') {
                end = end + 1 + next_nl;
            } else {
                end = n;
                break;
            }
        }

        let mut i = pos;
        while i < end && matches!(bytes[i], b' ' | b'\t') {
            i += 1;
        }
        if i < end {
            if bytes[i] == b'#' {
                emit_comment_with_todo(src, i, end, e);
            } else {
                let ws = i;
                while i < end && is_ident_cont(bytes[i]) {
                    i += 1;
                }
                if instrs.lookup(&src[ws..i]) == TokenKind::Keyword {
                    e.emit(ws, i, TokenKind::Keyword);
                    while i < end && matches!(bytes[i], b' ' | b'\t') {
                        i += 1;
                    }
                    if i < end {
                        e.embed_grammar(src, i, end, Some(bash()), TokenKind::Plain);
                    }
                }
            }
        }

        if end >= n {
            break;
        }
        pos = end + 1;
    }
}

/// Returns the Makefile grammar.
#[must_use]
pub fn make() -> &'static Grammar {
    MAKE_GRAM.get_or_init(|| {
        let dirs = WordTable::new(
            false,
            &[WordGroup {
                kind: TokenKind::Keyword,
                words: "define endef else endif export ifdef ifeq ifndef ifneq include override sinclude unexport vpath",
            }],
        );
        Grammar::new("make", &["makefile", "mk"], move |src, e| {
            scan_make(src, &dirs, e);
        })
    })
}

fn scan_make(src: &str, dirs: &WordTable, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut pos = 0;
    while pos < n && !e.stopped() {
        let nl = find_byte(&bytes[pos..], b'\n');
        let end = match nl {
            Some(idx) => pos + idx,
            None => n,
        };
        if pos < end {
            if bytes[pos] == b'\t' {
                e.embed_grammar(src, pos + 1, end, Some(bash()), TokenKind::Plain);
            } else {
                let mut i = pos;
                while i < end && bytes[i] == b' ' {
                    i += 1;
                }
                if i < end && bytes[i] == b'#' {
                    emit_comment_with_todo(src, i, end, e);
                } else if i < end {
                    let mut ws = i;
                    while ws < end && (is_ident_cont(bytes[ws]) || matches!(bytes[ws], b'.' | b'-'))
                    {
                        ws += 1;
                    }
                    let w = &src[i..ws];
                    if dirs.lookup(w) == TokenKind::Keyword || w == ".PHONY" {
                        e.emit(i, ws, TokenKind::Keyword);
                    } else if let Some(colon) = find_byte(&bytes[i..end], b':')
                        && colon > 0
                        && (i + colon + 1 >= end || bytes[i + colon + 1] != b'=')
                    {
                        e.emit(i, i + colon, TokenKind::Section);
                        e.emit(i + colon, i + colon + 1, TokenKind::Punctuation);
                        ws = i + colon + 1;
                    } else {
                        ws = i;
                    }
                    let mut k = ws;
                    while k < end {
                        if bytes[k] == b'#' {
                            emit_comment_with_todo(src, k, end, e);
                            break;
                        }
                        if bytes[k] == b'$' && k + 1 < end && matches!(bytes[k + 1], b'(' | b'{') {
                            let open = bytes[k + 1];
                            let close = if open == b'{' { b'}' } else { b')' };
                            let mut cur = Cursor {
                                src: &src[..end],
                                pos: k + 2,
                            };
                            cur.scan_balanced(open, close, false);
                            e.emit(k, cur.pos, TokenKind::Variable);
                            k = cur.pos;
                            continue;
                        }
                        k += 1;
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

/// Returns the unified diff / patch grammar.
#[must_use]
pub fn diff() -> &'static Grammar {
    DIFF_GRAM.get_or_init(|| Grammar::new("diff", &["patch"], scan_diff))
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

/// Returns the HTTP request/response grammar (with JSON/XML/HTML body
/// embedding).
#[must_use]
pub fn http() -> &'static Grammar {
    HTTP_GRAM.get_or_init(|| Grammar::new("http", &[], scan_http))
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

/// Returns the regular expression grammar.
#[must_use]
pub fn regex() -> &'static Grammar {
    REGEX_GRAM.get_or_init(|| Grammar::new("regex", &["regexp"], scan_regex))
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

/// Returns the plain-text fallback grammar.
#[must_use]
pub fn plain() -> &'static Grammar {
    PLAIN_GRAM.get_or_init(|| Grammar::new("plain", &["text", "txt"], |_, _| {}))
}
