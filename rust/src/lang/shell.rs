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
static BASH_ARGS_GRAM: OnceLock<Grammar> = OnceLock::new();
static BASH_MAKE_GRAM: OnceLock<Grammar> = OnceLock::new();
static DOCKER_GRAM: OnceLock<Grammar> = OnceLock::new();
static MAKE_GRAM: OnceLock<Grammar> = OnceLock::new();

#[derive(Clone, Copy, PartialEq, Eq)]
enum BashState {
    Cmd,
    Assign,
    Arg,
}

const fn is_bash_meta_or_space(b: u8) -> bool {
    matches!(
        b,
        b' ' | b'\t'
            | b'\n'
            | b'\r'
            | b';'
            | b'|'
            | b'&'
            | b'<'
            | b'>'
            | b'('
            | b')'
            | b'{'
            | b'}'
            | b'"'
            | b'\''
            | b'#'
            | b'='
    )
}

fn is_bash_cmd_intro_keyword(w: &str) -> bool {
    matches!(
        w,
        "if" | "elif" | "else" | "then" | "while" | "until" | "do" | "time" | "coproc"
    )
}

fn is_bash_expect_in_keyword(w: &str) -> bool {
    matches!(w, "for" | "case" | "select")
}

fn scan_bash_dollar(src: &str, pos: usize, make_mode: bool, e: &mut Emitter<'_>) -> usize {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if pos + 1 >= n {
        return pos + 1;
    }
    let next = bytes[pos + 1];
    if make_mode {
        match next {
            b'$' => {
                if pos + 2 < n {
                    let c = bytes[pos + 2];
                    if matches!(c, b'(' | b'{' | b'?' | b'#' | b'@' | b'*' | b'$' | b'!')
                        || is_ident_start(c)
                        || is_digit(c)
                    {
                        return scan_bash_dollar(src, pos + 1, false, e);
                    }
                    if c == b'-' {
                        e.emit(pos + 1, pos + 3, TokenKind::Variable);
                        return pos + 3;
                    }
                }
                return pos + 2;
            }
            b'(' | b'{' => {
                let close = if next == b'{' { b'}' } else { b')' };
                let mut cur = Cursor { src, pos: pos + 2 };
                cur.scan_balanced(next, close, false);
                e.emit(pos, cur.pos, TokenKind::Variable);
                return cur.pos;
            }
            b'<' | b'^' | b'+' | b'|' => {
                e.emit(pos, pos + 2, TokenKind::Variable);
                return pos + 2;
            }
            _ => {}
        }
    }
    match next {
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
            e.embed(src, pos + 2, expr_end, Some(bash()), TokenKind::Plain);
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

fn scan_bash_double_string(src: &str, start: usize, make_mode: bool, e: &mut Emitter<'_>) -> usize {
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
            i = scan_bash_dollar(src, i, make_mode, e);
            seg = i;
            continue;
        }
        i += 1;
    }
    e.emit(seg, n, TokenKind::String);
    n
}

fn scan_bash(src: &str, words: &WordTable, start_cmd: bool, make_mode: bool, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut state = if start_cmd {
        BashState::Cmd
    } else {
        BashState::Arg
    };
    let mut expect_in = false;
    let mut in_test = false;
    let mut i = 0;
    while i < n && !e.stopped() {
        let ch = bytes[i];
        if matches!(ch, b' ' | b'\t' | b'\r') {
            if state == BashState::Assign {
                state = BashState::Cmd;
            }
            i += 1;
        } else if ch == b'\n' {
            state = BashState::Cmd;
            expect_in = false;
            in_test = false;
            i += 1;
        } else if ch == b'\\'
            && i + 1 < n
            && (bytes[i + 1] == b'\n'
                || (bytes[i + 1] == b'\r' && i + 2 < n && bytes[i + 2] == b'\n'))
        {
            if state == BashState::Assign {
                state = BashState::Cmd;
            }
            i += if bytes[i + 1] == b'\r' { 3 } else { 2 };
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
            if state == BashState::Cmd {
                state = BashState::Arg;
            }
            i = cur.pos;
        } else if ch == b'"' {
            i = scan_bash_double_string(src, i, make_mode, e);
            if state == BashState::Cmd {
                state = BashState::Arg;
            }
        } else if ch == b'$' && i + 1 < n && bytes[i + 1] == b'\'' {
            let mut cur = Cursor { src, pos: i + 1 };
            cur.scan_quoted(b'\'', true, false);
            e.emit(i, cur.pos, TokenKind::String);
            if state == BashState::Cmd {
                state = BashState::Arg;
            }
            i = cur.pos;
        } else if ch == b'$' {
            i = scan_bash_dollar(src, i, make_mode, e);
            if state == BashState::Cmd {
                state = BashState::Arg;
            }
        } else if ch == b'-' && i + 1 < n && (is_ident_start(bytes[i + 1]) || bytes[i + 1] == b'-')
        {
            if i == 0 || matches!(bytes[i - 1], b' ' | b'\t') {
                let s = i;
                i += 1;
                while i < n && (is_ident_cont(bytes[i]) || bytes[i] == b'-') {
                    i += 1;
                }
                e.emit(s, i, TokenKind::Property);
                if state == BashState::Cmd {
                    state = BashState::Arg;
                }
                continue;
            }
            e.emit(i, i + 1, TokenKind::Operator);
            i += 1;
        } else if matches!(ch, b'|' | b'&' | b'>' | b'<' | b'=' | b'!') {
            let s = i;
            i += 1;
            if ch == b'=' {
                while i < n && bytes[i] == b'=' {
                    i += 1;
                }
            } else {
                while i < n && matches!(bytes[i], b'|' | b'&' | b'>' | b'<' | b'=') {
                    i += 1;
                }
            }
            e.emit(s, i, TokenKind::Operator);
            if matches!(ch, b'|' | b'&') && !in_test {
                state = BashState::Cmd;
                expect_in = false;
            } else if ch == b'!' && i == s + 1 && state == BashState::Cmd {
                // Pipeline negation `! cmd` preserves command position.
            } else if matches!(ch, b'>' | b'<') {
                state = BashState::Arg;
            }
        } else if matches!(ch, b'(' | b')' | b'{' | b'}' | b'[' | b']' | b';') {
            e.emit(i, i + 1, TokenKind::Punctuation);
            i += 1;
            match ch {
                b';' => {
                    state = BashState::Cmd;
                    expect_in = false;
                    in_test = false;
                }
                b'{' => {
                    state = BashState::Cmd;
                    expect_in = false;
                }
                b'[' => {
                    if state == BashState::Cmd {
                        in_test = true;
                    }
                    state = BashState::Arg;
                }
                b']' => {
                    in_test = false;
                    state = BashState::Arg;
                }
                b'(' => {
                    if state != BashState::Cmd {
                        state = BashState::Arg;
                    }
                }
                b')' | b'}' => {
                    state = BashState::Arg;
                }
                _ => {}
            }
        } else if is_digit(ch) && (i == 0 || matches!(bytes[i - 1], b' ' | b'\t' | b'=')) {
            let s = i;
            while i < n && is_digit(bytes[i]) {
                i += 1;
            }
            if i == n || !is_ident_cont(bytes[i]) {
                e.emit(s, i, TokenKind::Number);
                if state == BashState::Cmd {
                    state = BashState::Arg;
                }
            }
        } else if state == BashState::Cmd && matches!(ch, b'.' | b'/') {
            let s = i;
            i += 1;
            while i < n && !is_bash_meta_or_space(bytes[i]) {
                i += 1;
            }
            e.emit(s, i, TokenKind::Func);
            state = BashState::Arg;
        } else if is_ident_start(ch) {
            let s = i;
            let mut has_hyphen = false;
            i += 1;
            while i < n && (is_ident_cont(bytes[i]) || bytes[i] == b'-') {
                if bytes[i] == b'-' {
                    has_hyphen = true;
                }
                i += 1;
            }
            if !has_hyphen && i < n && bytes[i] == b'=' {
                e.emit(s, i, TokenKind::Variable);
                if state == BashState::Cmd {
                    state = BashState::Assign;
                }
            } else if state == BashState::Cmd {
                if i < n && matches!(bytes[i], b'/' | b'.') {
                    while i < n && !is_bash_meta_or_space(bytes[i]) {
                        i += 1;
                    }
                    e.emit(s, i, TokenKind::Func);
                    state = BashState::Arg;
                } else {
                    let w = &src[s..i];
                    match words.lookup(w) {
                        TokenKind::Keyword => {
                            e.emit(s, i, TokenKind::Keyword);
                            if is_bash_cmd_intro_keyword(w) {
                                state = BashState::Cmd;
                            } else if is_bash_expect_in_keyword(w) {
                                state = BashState::Arg;
                                expect_in = true;
                            } else {
                                state = BashState::Arg;
                            }
                        }
                        TokenKind::Constant => {
                            e.emit(s, i, TokenKind::Constant);
                            state = BashState::Arg;
                        }
                        TokenKind::Func => {
                            e.emit(s, i, TokenKind::Func);
                        }
                        _ => {
                            e.emit(s, i, TokenKind::Func);
                            state = BashState::Arg;
                        }
                    }
                }
            } else {
                let w = &src[s..i];
                if expect_in && w == "in" {
                    e.emit(s, i, TokenKind::Keyword);
                    expect_in = false;
                } else if matches!(w, "true" | "false")
                    && (s == 0 || matches!(bytes[s - 1], b' ' | b'\t' | b'='))
                    && (i == n || is_bash_meta_or_space(bytes[i]))
                {
                    e.emit(s, i, TokenKind::Constant);
                }
            }
        } else {
            if state == BashState::Cmd && !matches!(ch, b'@' | b'\\') {
                state = BashState::Arg;
            }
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
                    let instr = &src[ws..i];
                    e.emit(ws, i, TokenKind::Keyword);
                    while i < end && matches!(bytes[i], b' ' | b'\t') {
                        i += 1;
                    }
                    if i < end {
                        let sub = if instr.eq_ignore_ascii_case("run")
                            || instr.eq_ignore_ascii_case("cmd")
                            || instr.eq_ignore_ascii_case("entrypoint")
                        {
                            bash()
                        } else {
                            bash_args()
                        };
                        e.embed(src, i, end, Some(sub), TokenKind::Plain);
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
                e.embed(src, pos + 1, end, Some(bash_make()), TokenKind::Plain);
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

fn bash_word_table() -> WordTable {
    WordTable::new(
        false,
        &[
            WordGroup {
                kind: TokenKind::Keyword,
                words: "break case continue coproc declare do done elif else esac exit export fi for function if in local readonly return select set then time typeset unset until while",
            },
            WordGroup {
                kind: TokenKind::Func,
                words: "builtin command doas env exec nohup sudo",
            },
            WordGroup {
                kind: TokenKind::Constant,
                words: "true false",
            },
        ],
    )
}

fn bash_args() -> &'static Grammar {
    BASH_ARGS_GRAM.get_or_init(|| {
        let words = bash_word_table();
        Grammar::new("bash", &[], move |src, e| {
            scan_bash(src, &words, false, false, e);
        })
    })
}

fn bash_make() -> &'static Grammar {
    BASH_MAKE_GRAM.get_or_init(|| {
        let words = bash_word_table();
        Grammar::new("bash", &[], move |src, e| {
            scan_bash(src, &words, true, true, e);
        })
    })
}

/// Returns the Bash / Shell grammar.
#[must_use]
pub fn bash() -> &'static Grammar {
    BASH_GRAM.get_or_init(|| {
        let words = bash_word_table();
        Grammar::new(
            "bash",
            &["sh", "shell", "zsh", "fish", "console"],
            move |src, e| {
                scan_bash(src, &words, true, false, e);
            },
        )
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
