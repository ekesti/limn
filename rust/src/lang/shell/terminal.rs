use std::sync::OnceLock;

use crate::cursor::{
    Cursor, emit_comment_with_todo, find_byte, has_call_paren, is_digit, is_hex_digit,
    is_ident_cont, is_ident_start, scan_escape, scan_number,
};
use crate::{Emitter, Grammar, TokenKind, WordGroup, WordTable};

static PS_GRAM: OnceLock<Grammar> = OnceLock::new();
static BAT_GRAM: OnceLock<Grammar> = OnceLock::new();
static ASM_GRAM: OnceLock<Grammar> = OnceLock::new();
static LOG_GRAM: OnceLock<Grammar> = OnceLock::new();

const LOG_UNITS: &[&str] = &["ms", "us", "ns", "kb", "mb", "gb", "s", "m", "h"];

const fn is_hyphen_ident_cont(c: u8) -> bool {
    is_ident_cont(c) || c == b'-'
}

const fn is_ps_var_cont(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'_' || c == b':'
}

const fn is_ps_dash_param_boundary(c: u8) -> bool {
    matches!(
        c,
        b' ' | b'\t' | b'\n' | b'\r' | b'(' | b'{' | b'|' | b';' | b',' | b'='
    )
}

const fn is_space_or_eol(c: u8) -> bool {
    matches!(c, b' ' | b'\t' | b'\r' | b'\n')
}

const fn is_log_ident_cont(c: u8) -> bool {
    is_ident_cont(c) || c == b'.' || c == b'-'
}

fn next_rune_end(src: &str, pos: usize) -> usize {
    let bytes = src.as_bytes();
    if pos >= bytes.len() {
        return bytes.len();
    }
    if bytes[pos] < 0x80 {
        return pos + 1;
    }
    let ch_len = src[pos..].chars().next().map(char::len_utf8).unwrap_or(1);
    pos + ch_len
}

fn emit_comment_eol(src: &str, pos: usize, e: &mut Emitter<'_>) -> usize {
    let bytes = src.as_bytes();
    let end = match find_byte(&bytes[pos..], b'\n') {
        Some(nl) => pos + nl,
        None => bytes.len(),
    };
    emit_comment_with_todo(src, pos, end, e);
    end
}

fn scan_quoted_escaped(src: &str, pos: usize, quote: u8, e: &mut Emitter<'_>) -> usize {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = pos + 1;
    let mut seg = pos;
    while i < n {
        let ch = bytes[i];
        if ch == quote {
            i += 1;
            e.emit(seg, i, TokenKind::String);
            return i;
        }
        if ch == b'\n' {
            if i > seg {
                e.emit(seg, i, TokenKind::String);
            }
            return i;
        }
        if ch == b'\\' {
            if i > seg {
                e.emit(seg, i, TokenKind::String);
            }
            let esc_end = scan_escape(src, i);
            e.emit(i, esc_end, TokenKind::Escape);
            i = esc_end;
            seg = i;
            continue;
        }
        i += 1;
    }
    if n > seg {
        e.emit(seg, n, TokenKind::String);
    }
    n
}

fn scan_ps_double_string(src: &str, pos: usize, e: &mut Emitter<'_>) -> usize {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = pos + 1;
    let mut seg = pos;
    while i < n {
        let ch = bytes[i];
        if ch == b'"' {
            i += 1;
            e.emit(seg, i, TokenKind::String);
            return i;
        }
        if ch == b'`' && i + 1 < n {
            if i > seg {
                e.emit(seg, i, TokenKind::String);
            }
            let esc_end = next_rune_end(src, i + 1);
            e.emit(i, esc_end, TokenKind::Escape);
            i = esc_end;
            seg = i;
            continue;
        }
        if ch == b'$' && i + 1 < n {
            if bytes[i + 1] == b'{' {
                if i > seg {
                    e.emit(seg, i, TokenKind::String);
                }
                let mut cur = Cursor { src, pos: i + 2 };
                cur.scan_balanced(b'{', b'}', false);
                e.emit(i, cur.pos, TokenKind::Variable);
                i = cur.pos;
                seg = i;
                continue;
            }
            if is_ident_start(bytes[i + 1]) {
                if i > seg {
                    e.emit(seg, i, TokenKind::String);
                }
                let mut end = i + 2;
                while end < n && is_ps_var_cont(bytes[end]) {
                    end += 1;
                }
                e.emit(i, end, TokenKind::Variable);
                i = end;
                seg = i;
                continue;
            }
        }
        i += 1;
    }
    if n > seg {
        e.emit(seg, n, TokenKind::String);
    }
    n
}

fn scan_ps_single_string(src: &str, pos: usize, e: &mut Emitter<'_>) -> usize {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = pos + 1;
    while i < n {
        if bytes[i] == b'\'' {
            if i + 1 < n && bytes[i + 1] == b'\'' {
                i += 2;
                continue;
            }
            i += 1;
            e.emit(pos, i, TokenKind::String);
            return i;
        }
        i += 1;
    }
    e.emit(pos, n, TokenKind::String);
    n
}

fn is_ps_keep_cmd_keyword(w: &str) -> bool {
    w.eq_ignore_ascii_case("else")
        || w.eq_ignore_ascii_case("do")
        || w.eq_ignore_ascii_case("try")
        || w.eq_ignore_ascii_case("finally")
        || w.eq_ignore_ascii_case("begin")
        || w.eq_ignore_ascii_case("process")
        || w.eq_ignore_ascii_case("end")
}

fn scan_powershell(
    src: &str,
    words: &WordTable,
    ops: &WordTable,
    consts: &WordTable,
    e: &mut Emitter<'_>,
) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    let mut cmd_pos = true;
    let mut expect_in = false;
    while i < n && !e.stopped() {
        let ch = bytes[i];
        if ch == b'<' && i + 1 < n && bytes[i + 1] == b'#' {
            let mut cur = Cursor { src, pos: i + 2 };
            cur.scan_until("#>");
            emit_comment_with_todo(src, i, cur.pos, e);
            i = cur.pos;
        } else if ch == b'#' {
            i = emit_comment_eol(src, i, e);
        } else if ch == b'"' {
            i = scan_ps_double_string(src, i, e);
            cmd_pos = false;
        } else if ch == b'\'' {
            i = scan_ps_single_string(src, i, e);
            cmd_pos = false;
        } else if ch == b'$' {
            if i + 1 < n && bytes[i + 1] == b'{' {
                let mut cur = Cursor { src, pos: i + 2 };
                cur.scan_balanced(b'{', b'}', false);
                e.emit(i, cur.pos, TokenKind::Variable);
                i = cur.pos;
            } else if i + 1 < n && is_ps_var_cont(bytes[i + 1]) {
                let mut end = i + 2;
                while end < n && is_ps_var_cont(bytes[end]) {
                    end += 1;
                }
                let kind = match consts.lookup(&src[i + 1..end]) {
                    TokenKind::Plain => TokenKind::Variable,
                    k => k,
                };
                e.emit(i, end, kind);
                i = end;
            } else {
                i += 1;
            }
            cmd_pos = false;
        } else if ch == b'-'
            && (i == 0 || is_ps_dash_param_boundary(bytes[i - 1]))
            && i + 1 < n
            && bytes[i + 1].is_ascii_alphabetic()
        {
            let mut end = i + 2;
            while end < n && is_hyphen_ident_cont(bytes[end]) {
                end += 1;
            }
            let kind = match ops.lookup(&src[i + 1..end]) {
                TokenKind::Plain => TokenKind::Property,
                k => k,
            };
            e.emit(i, end, kind);
            i = end;
            cmd_pos = false;
        } else if is_ident_start(ch) && (i == 0 || !is_hyphen_ident_cont(bytes[i - 1])) {
            let mut end = i + 1;
            while end < n && is_hyphen_ident_cont(bytes[end]) {
                end += 1;
            }
            let w = &src[i..end];
            if cmd_pos {
                if words.lookup(w) == TokenKind::Keyword {
                    e.emit(i, end, TokenKind::Keyword);
                    if w.eq_ignore_ascii_case("foreach") {
                        cmd_pos = false;
                        expect_in = true;
                    } else if !is_ps_keep_cmd_keyword(w) {
                        cmd_pos = false;
                    }
                } else {
                    e.emit(i, end, TokenKind::Func);
                    cmd_pos = false;
                }
            } else if expect_in && w.eq_ignore_ascii_case("in") {
                e.emit(i, end, TokenKind::Keyword);
                expect_in = false;
            } else if has_call_paren(src, end) {
                e.emit(i, end, TokenKind::Func);
            }
            i = end;
        } else if is_digit(ch) && (i == 0 || !is_hyphen_ident_cont(bytes[i - 1])) {
            let end = scan_number(src, i);
            e.emit(i, end, TokenKind::Number);
            i = end;
            cmd_pos = false;
        } else if matches!(ch, b';' | b'{' | b'}') {
            e.emit(i, i + 1, TokenKind::Punctuation);
            i += 1;
            cmd_pos = true;
            expect_in = false;
        } else if matches!(ch, b'(' | b')' | b'[' | b']' | b'.' | b',' | b':') {
            e.emit(i, i + 1, TokenKind::Punctuation);
            i += 1;
            cmd_pos = false;
        } else if matches!(ch, b'&' | b'|') {
            if i + 1 < n && bytes[i + 1] == ch {
                e.emit(i, i + 2, TokenKind::Operator);
                i += 2;
            } else {
                e.emit(i, i + 1, TokenKind::Operator);
                i += 1;
            }
            cmd_pos = true;
        } else if ch == b'=' {
            if i + 1 < n && bytes[i + 1] == b'=' {
                e.emit(i, i + 2, TokenKind::Operator);
                i += 2;
                cmd_pos = false;
            } else {
                e.emit(i, i + 1, TokenKind::Operator);
                i += 1;
                cmd_pos = true;
            }
        } else if matches!(ch, b'+' | b'-' | b'*' | b'/' | b'%' | b'<' | b'>' | b'!') {
            e.emit(i, i + 1, TokenKind::Operator);
            i += 1;
            cmd_pos = false;
        } else if ch == b'\n' {
            cmd_pos = true;
            expect_in = false;
            i += 1;
        } else {
            i += 1;
        }
    }
}

fn is_bat_echo_end(bytes: &[u8], mut pos: usize) -> bool {
    while pos < bytes.len() && matches!(bytes[pos], b' ' | b'\t') {
        pos += 1;
    }
    pos == bytes.len() || matches!(bytes[pos], b'\n' | b'\r' | b'&' | b'|')
}

fn scan_bat(src: &str, cmd_words: &WordTable, cond_words: &WordTable, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    let mut line_start = true;
    let mut cmd_pos = true;
    let mut after_echo = false;
    let mut in_if = false;
    let mut expect_in = false;
    let mut expect_do = false;
    while i < n && !e.stopped() {
        let ch = bytes[i];
        if ch == b'\n' {
            line_start = true;
            cmd_pos = true;
            after_echo = false;
            in_if = false;
            expect_in = false;
            expect_do = false;
            i += 1;
            continue;
        }
        if matches!(ch, b' ' | b'\t' | b'\r') {
            i += 1;
            continue;
        }
        if line_start && ch == b':' {
            if i + 1 < n && bytes[i + 1] == b':' {
                i = emit_comment_eol(src, i, e);
                line_start = false;
                cmd_pos = false;
                continue;
            }
            if i + 1 < n && !is_space_or_eol(bytes[i + 1]) {
                let mut end = i + 2;
                while end < n && !is_space_or_eol(bytes[end]) {
                    end += 1;
                }
                e.emit(i, end, TokenKind::Section);
                i = end;
                line_start = false;
                cmd_pos = false;
                continue;
            }
        }
        if line_start
            && i + 3 <= n
            && bytes[i..i + 3].eq_ignore_ascii_case(b"rem")
            && (i + 3 == n || is_space_or_eol(bytes[i + 3]))
        {
            i = emit_comment_eol(src, i, e);
            line_start = false;
            cmd_pos = false;
            continue;
        }
        if ch == b'"' {
            let mut end = i + 1;
            while end < n && !matches!(bytes[end], b'"' | b'\n') {
                end += 1;
            }
            if end < n && bytes[end] == b'"' {
                end += 1;
            }
            e.emit(i, end, TokenKind::String);
            i = end;
            cmd_pos = false;
            after_echo = false;
        } else if ch == b'%' {
            if i + 2 < n && bytes[i + 1] == b'%' && bytes[i + 2].is_ascii_alphabetic() {
                e.emit(i, i + 3, TokenKind::Variable);
                i += 3;
            } else if i + 2 < n && bytes[i + 1] == b'~' && bytes[i + 2].is_ascii_alphanumeric() {
                let mut end = i + 3;
                while end < n && bytes[end].is_ascii_alphanumeric() {
                    end += 1;
                }
                e.emit(i, end, TokenKind::Variable);
                i = end;
            } else if i + 1 < n && (is_digit(bytes[i + 1]) || bytes[i + 1] == b'*') {
                e.emit(i, i + 2, TokenKind::Variable);
                i += 2;
            } else if i + 1 < n && is_ident_start(bytes[i + 1]) {
                let mut end = i + 2;
                while end < n && is_ident_cont(bytes[end]) {
                    end += 1;
                }
                if end < n && bytes[end] == b'%' {
                    end += 1;
                    e.emit(i, end, TokenKind::Variable);
                    i = end;
                } else {
                    i += 1;
                }
            } else {
                i += 1;
            }
            cmd_pos = false;
            after_echo = false;
        } else if ch == b'!' && i + 1 < n && is_ident_start(bytes[i + 1]) {
            let mut end = i + 2;
            while end < n && is_ident_cont(bytes[end]) {
                end += 1;
            }
            if end < n && bytes[end] == b'!' {
                end += 1;
                e.emit(i, end, TokenKind::Variable);
                i = end;
            } else {
                i += 1;
            }
            cmd_pos = false;
            after_echo = false;
        } else if is_ident_start(ch) {
            let mut end = i + 1;
            while end < n && is_ident_cont(bytes[end]) {
                end += 1;
            }
            let w = &src[i..end];
            if cmd_pos {
                if cmd_words.lookup(w) == TokenKind::Keyword {
                    e.emit(i, end, TokenKind::Keyword);
                    if w.eq_ignore_ascii_case("echo") {
                        cmd_pos = false;
                        after_echo = true;
                    } else if w.eq_ignore_ascii_case("if") {
                        cmd_pos = false;
                        in_if = true;
                    } else if w.eq_ignore_ascii_case("for") {
                        cmd_pos = false;
                        expect_in = true;
                    } else {
                        cmd_pos = w.eq_ignore_ascii_case("else")
                            || w.eq_ignore_ascii_case("call")
                            || w.eq_ignore_ascii_case("start");
                    }
                } else {
                    e.emit(i, end, TokenKind::Func);
                    cmd_pos = false;
                }
            } else if after_echo {
                after_echo = false;
                if (w.eq_ignore_ascii_case("on") || w.eq_ignore_ascii_case("off"))
                    && is_bat_echo_end(bytes, end)
                {
                    e.emit(i, end, TokenKind::Keyword);
                }
            } else if in_if && cond_words.lookup(w) == TokenKind::Keyword {
                e.emit(i, end, TokenKind::Keyword);
            } else if expect_in && w.eq_ignore_ascii_case("in") {
                e.emit(i, end, TokenKind::Keyword);
                expect_in = false;
                expect_do = true;
            } else if expect_do && w.eq_ignore_ascii_case("do") {
                e.emit(i, end, TokenKind::Keyword);
                expect_do = false;
                cmd_pos = true;
            }
            i = end;
        } else if is_digit(ch) {
            let end = scan_number(src, i);
            e.emit(i, end, TokenKind::Number);
            i = end;
            cmd_pos = false;
            after_echo = false;
        } else if matches!(ch, b'&' | b'|') {
            e.emit(i, i + 1, TokenKind::Operator);
            i += 1;
            cmd_pos = true;
            after_echo = false;
            in_if = false;
            expect_in = false;
            expect_do = false;
        } else if ch == b'@' {
            e.emit(i, i + 1, TokenKind::Operator);
            i += 1;
            after_echo = false;
        } else if matches!(ch, b'>' | b'<' | b'=') {
            e.emit(i, i + 1, TokenKind::Operator);
            i += 1;
            cmd_pos = false;
            after_echo = false;
        } else if ch == b'(' {
            e.emit(i, i + 1, TokenKind::Punctuation);
            i += 1;
            cmd_pos = !expect_do;
            in_if = false;
            after_echo = false;
        } else if ch == b')' {
            e.emit(i, i + 1, TokenKind::Punctuation);
            i += 1;
            cmd_pos = false;
            after_echo = false;
        } else if matches!(ch, b'.' | b',') {
            e.emit(i, i + 1, TokenKind::Punctuation);
            i += 1;
            after_echo = false;
        } else {
            i += 1;
            after_echo = false;
        }
        line_start = false;
    }
}

fn scan_asm(src: &str, words: &WordTable, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    let mut line_start = true;
    let mut expect_instr = true;
    while i < n && !e.stopped() {
        let ch = bytes[i];
        if ch == b'\n' {
            line_start = true;
            expect_instr = true;
            i += 1;
            continue;
        }
        if matches!(ch, b' ' | b'\t' | b'\r') {
            i += 1;
            continue;
        }
        if ch == b';' || (ch == b'/' && i + 1 < n && bytes[i + 1] == b'/') {
            i = emit_comment_eol(src, i, e);
        } else if ch == b'/' && i + 1 < n && bytes[i + 1] == b'*' {
            let mut cur = Cursor { src, pos: i + 2 };
            cur.scan_until("*/");
            emit_comment_with_todo(src, i, cur.pos, e);
            i = cur.pos;
            if i > 0 && bytes[i - 1] == b'\n' {
                line_start = true;
                expect_instr = true;
            } else {
                line_start = false;
            }
            continue;
        } else if ch == b'#' {
            if line_start || i + 1 >= n || is_space_or_eol(bytes[i + 1]) {
                i = emit_comment_eol(src, i, e);
            } else {
                e.emit(i, i + 1, TokenKind::Operator);
                i += 1;
            }
        } else if ch == b'"' || ch == b'\'' {
            i = scan_quoted_escaped(src, i, ch, e);
            expect_instr = false;
        } else if ch == b'%' {
            if i + 1 < n && bytes[i + 1].is_ascii_alphanumeric() {
                let mut end = i + 2;
                while end < n && bytes[end].is_ascii_alphanumeric() {
                    end += 1;
                }
                e.emit(i, end, TokenKind::Variable);
                i = end;
            } else {
                i += 1;
            }
            expect_instr = false;
        } else if ch == b'.' {
            if i + 1 < n && is_ident_start(bytes[i + 1]) {
                let mut end = i + 2;
                while end < n && (is_ident_cont(bytes[end]) || bytes[end] == b'.') {
                    end += 1;
                }
                if end < n && bytes[end] == b':' {
                    end += 1;
                    e.emit(i, end, TokenKind::Section);
                    expect_instr = true;
                } else {
                    e.emit(i, end, TokenKind::Keyword);
                    expect_instr = false;
                }
                i = end;
            } else {
                e.emit(i, i + 1, TokenKind::Punctuation);
                i += 1;
                expect_instr = false;
            }
        } else if is_ident_start(ch) {
            let mut end = i + 1;
            while end < n && is_ident_cont(bytes[end]) {
                end += 1;
            }
            if end < n && bytes[end] == b':' {
                end += 1;
                e.emit(i, end, TokenKind::Section);
                expect_instr = true;
            } else {
                let kind = words.lookup(&src[i..end]);
                if expect_instr {
                    if matches!(kind, TokenKind::Keyword | TokenKind::Variable) {
                        e.emit(i, end, kind);
                    }
                    expect_instr = false;
                } else if kind == TokenKind::Variable {
                    e.emit(i, end, kind);
                }
            }
            i = end;
        } else if is_digit(ch) {
            let end = scan_number(src, i);
            e.emit(i, end, TokenKind::Number);
            i = end;
        } else if ch == b'$' {
            if i + 1 < n && is_digit(bytes[i + 1]) {
                let end = scan_number(src, i + 1);
                e.emit(i, end, TokenKind::Number);
                i = end;
            } else if i + 1 < n && is_hex_digit(bytes[i + 1]) {
                let mut end = i + 2;
                while end < n && is_hex_digit(bytes[end]) {
                    end += 1;
                }
                e.emit(i, end, TokenKind::Number);
                i = end;
            } else {
                e.emit(i, i + 1, TokenKind::Operator);
                i += 1;
            }
        } else if matches!(ch, b'(' | b')' | b'[' | b']' | b',' | b':') {
            e.emit(i, i + 1, TokenKind::Punctuation);
            i += 1;
        } else if matches!(ch, b'+' | b'-' | b'*' | b'/') {
            e.emit(i, i + 1, TokenKind::Operator);
            i += 1;
        } else {
            i += 1;
        }
        line_start = false;
    }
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
                if is_space_or_eol(c)
                    || matches!(c, b'"' | b'\'' | b'<' | b'>' | b')' | b']' | b'}' | b',')
                {
                    break;
                }
                end += 1;
            }
            e.emit(i, end, TokenKind::String);
            i = end;
        } else if ch == b'"' || ch == b'\'' {
            i = scan_quoted_escaped(src, i, ch, e);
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

/// Returns the PowerShell grammar.
#[must_use]
pub fn powershell() -> &'static Grammar {
    PS_GRAM.get_or_init(|| {
        let words = WordTable::new(
            true,
            &[WordGroup {
                kind: TokenKind::Keyword,
                words: "begin break catch class continue data do dynamicparam else elseif end enum exit filter finally for foreach from function if in param process return switch throw trap try until using while",
            }],
        );
        let ops = WordTable::new(
            true,
            &[WordGroup {
                kind: TokenKind::Operator,
                words: "eq ne gt lt ge le like notlike match notmatch contains notcontains in notin and or not xor band bor bxor bnot is isnot as f replace split join shl shr",
            }],
        );
        let consts = WordTable::new(
            true,
            &[WordGroup {
                kind: TokenKind::Constant,
                words: "true false null",
            }],
        );
        Grammar::new("powershell", &["ps1", "pwsh"], move |src, e| {
            scan_powershell(src, &words, &ops, &consts, e);
        })
    })
}

/// Returns the Windows batch script grammar.
#[must_use]
pub fn bat() -> &'static Grammar {
    BAT_GRAM.get_or_init(|| {
        let cmd_words = WordTable::new(
            true,
            &[WordGroup {
                kind: TokenKind::Keyword,
                words: "echo if for else call start set setlocal endlocal goto exit shift rem",
            }],
        );
        let cond_words = WordTable::new(
            true,
            &[WordGroup {
                kind: TokenKind::Keyword,
                words: "not exist defined errorlevel equ neq lss leq gtr geq",
            }],
        );
        Grammar::new("bat", &["cmd", "batch"], move |src, e| {
            scan_bat(src, &cmd_words, &cond_words, e);
        })
    })
}

/// Returns the Assembly grammar (x86-64, ARM64, RISC-V).
#[must_use]
pub fn asm() -> &'static Grammar {
    ASM_GRAM.get_or_init(|| {
        let words = WordTable::new(
            true,
            &[
                WordGroup {
                    kind: TokenKind::Keyword,
                    words: "mov movq movl movw movb movzx movsx movabs lea leaq push pushq pop popq add addq addl sub subq subl mul imul div idiv inc dec neg and or xor not shl shr sar sal rol ror cmp cmpq cmpl test jmp je jne jz jnz jg jge jl jle ja jae jb jbe call callq ret retq nop syscall sysenter int hlt ldr str stp ldp adrp adr b bl br blr cbz cbnz beq bne bgt blt svc addi ld sd lw sw jal jalr ecall section segment global extern bits db dw dd dq dt resb resw resd resq equ times",
                },
                WordGroup {
                    kind: TokenKind::Variable,
                    words: "rax rbx rcx rdx rsi rdi rbp rsp r8 r9 r10 r11 r12 r13 r14 r15 rip eax ebx ecx edx esi edi ebp esp eip ax bx cx dx si di bp sp al bl cl dl ah bh ch dh xmm0 xmm1 xmm2 xmm3 xmm4 xmm5 xmm6 xmm7 x0 x1 x2 x3 x4 x5 x6 x7 x8 x9 x10 x11 x12 x13 x14 x15 x16 x17 x18 x19 x20 x21 x22 x23 x24 x25 x26 x27 x28 x29 x30 w0 w1 w2 w3 w4 w5 w6 w7 lr pc fp zero ra gp tp t0 t1 t2 t3 t4 t5 t6 s0 s1 s2 s3 s4 s5 s6 s7 a0 a1 a2 a3 a4 a5 a6 a7",
                },
            ],
        );
        Grammar::new("asm", &["s", "nasm", "assembly"], move |src, e| {
            scan_asm(src, &words, e);
        })
    })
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
                    words: "error err fatal panic crit critical alert emerg fail failed",
                },
                WordGroup {
                    kind: TokenKind::Constant,
                    words: "warn warning deprecated true false null nil",
                },
                WordGroup {
                    kind: TokenKind::Inserted,
                    words: "info ok success passed",
                },
                WordGroup {
                    kind: TokenKind::Comment,
                    words: "debug trace verbose",
                },
            ],
        );
        Grammar::new("log", &["logs"], move |src, e| scan_log(src, &words, e))
    })
}
