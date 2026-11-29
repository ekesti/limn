mod formats;
mod terminal;

use std::sync::OnceLock;

pub use formats::{diff, http, plain, regex};
pub use terminal::{asm, bat, log, powershell};

use crate::cursor::{
    Cursor, emit_comment_with_todo, find_byte, is_digit, is_ident_cont, is_ident_start,
};
use crate::{Emitter, Grammar, TokenKind, WordGroup, WordTable};

static BASH_GRAM: OnceLock<Grammar> = OnceLock::new();
static DOCKER_GRAM: OnceLock<Grammar> = OnceLock::new();
static MAKE_GRAM: OnceLock<Grammar> = OnceLock::new();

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
