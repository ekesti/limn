use std::sync::OnceLock;

use crate::cursor::{
    emit_comment_with_todo, find_byte, find_bytes, has_call_paren, is_digit, is_ident_cont,
    is_ident_start, scan_escape, scan_number,
};
use crate::lang::code::try_prefix_ident;
use crate::lang::shared::{STR_ESCAPES, STR_MULTILINE, build_word_table, scan_string_delim};
use crate::{Emitter, Grammar, TokenKind, WordTable};

static PY_GRAM: OnceLock<Grammar> = OnceLock::new();

#[derive(Copy, Clone, PartialEq, Eq)]
enum PyMode {
    Root,
    AfterDot,
    Expr,
    NestedBrace,
    TypeExpect,
    FStr {
        quote: u8,
        triple: bool,
        escapes: bool,
    },
}

const PY_PLAIN_PUNCT: [bool; 256] = {
    let mut t = [false; 256];
    let punct = b"{}()[].,;:";
    let mut i = 0;
    while i < punct.len() {
        t[punct[i] as usize] = true;
        i += 1;
    }
    t[b'.' as usize] = false;
    t
};

const PY_PLAIN_OPER: [bool; 256] = {
    let mut t = [false; 256];
    let oper = b"+-*/%&|^~!=<>?";
    let mut i = 0;
    while i < oper.len() {
        t[oper[i] as usize] = true;
        i += 1;
    }
    t[b'-' as usize] = false;
    t
};

#[inline]
fn emit_py_ident(
    src: &str,
    start: usize,
    end: usize,
    words: &WordTable,
    e: &mut Emitter<'_>,
) -> bool {
    let w = &src[start..end];
    let mut kind = words.lookup(w);
    if kind == TokenKind::Plain && has_call_paren(src, end) {
        kind = TokenKind::Func;
    }
    if kind != TokenKind::Plain {
        e.emit(start, end, kind);
    }
    kind == TokenKind::Keyword && w == "class"
}

const fn is_py_prefix_byte(ch: u8) -> bool {
    matches!(ch, b'f' | b'F' | b'r' | b'R' | b'b' | b'B' | b'u' | b'U')
}

fn scan_py_raw_delim(bytes: &[u8], body_pos: usize, close_delim: &[u8], multiline: bool) -> usize {
    if let Some(idx) = find_bytes(&bytes[body_pos..], close_delim) {
        let end = body_pos + idx + close_delim.len();
        if !multiline && let Some(nl) = find_byte(&bytes[body_pos..body_pos + idx], b'\n') {
            return body_pos + nl;
        }
        return end;
    }
    if !multiline && let Some(nl) = find_byte(&bytes[body_pos..], b'\n') {
        return body_pos + nl;
    }
    bytes.len()
}

fn try_py_prefixed_str(
    src: &str,
    pos: usize,
    e: &mut Emitter<'_>,
) -> Option<(usize, Option<PyMode>)> {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut p = pos;
    let (mut is_f, mut is_r) = (false, false);
    while p < n && p < pos + 2 && is_py_prefix_byte(bytes[p]) {
        match bytes[p] {
            b'f' | b'F' => is_f = true,
            b'r' | b'R' => is_r = true,
            _ => {}
        }
        p += 1;
    }
    if p >= n || !matches!(bytes[p], b'"' | b'\'') {
        return None;
    }
    let q = bytes[p];
    let triple = p + 2 < n && bytes[p + 1] == q && bytes[p + 2] == q;
    let body_start = if triple { p + 3 } else { p + 1 };
    let close_delim = if triple {
        &src[p..p + 3]
    } else {
        &src[p..p + 1]
    };
    if !is_f {
        if is_r {
            let end = scan_py_raw_delim(bytes, body_start, close_delim.as_bytes(), triple);
            e.emit(pos, end, TokenKind::String);
            return Some((end, None));
        }
        let flags = STR_ESCAPES | if triple { STR_MULTILINE } else { 0 };
        let end = scan_string_delim(src, pos, body_start, close_delim.as_bytes(), flags, e);
        return Some((end, None));
    }
    e.emit(pos, body_start, TokenKind::String);
    Some((
        body_start,
        Some(PyMode::FStr {
            quote: q,
            triple,
            escapes: !is_r,
        }),
    ))
}

fn scan_python(src: &str, words: &WordTable, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if n == 0 {
        return;
    }

    let mut stack = [PyMode::Root; 32];
    let mut sp = 0usize;
    let mut mode = PyMode::Root;
    let mut i = 0usize;

    while i < n && !e.stopped() {
        match mode {
            PyMode::AfterDot => {
                while i < n && matches!(bytes[i], b' ' | b'\t' | b'\n' | b'\r') {
                    i += 1;
                }
                if i < n && is_ident_start(bytes[i]) {
                    let start = i;
                    i += 1;
                    while i < n && is_ident_cont(bytes[i]) {
                        i += 1;
                    }
                    if has_call_paren(src, i) {
                        e.emit(start, i, TokenKind::Func);
                    }
                }
                if sp > 0 {
                    sp -= 1;
                    mode = stack[sp];
                } else {
                    mode = PyMode::Root;
                }
            }
            PyMode::TypeExpect => {
                while i < n && matches!(bytes[i], b' ' | b'\t' | b'\n' | b'\r') {
                    i += 1;
                }
                if i < n && is_ident_start(bytes[i]) {
                    let start = i;
                    i += 1;
                    while i < n && is_ident_cont(bytes[i]) {
                        i += 1;
                    }
                    let out = match words.lookup(&src[start..i]) {
                        TokenKind::Keyword => TokenKind::Keyword,
                        TokenKind::Constant => TokenKind::Constant,
                        _ => TokenKind::Type,
                    };
                    e.emit(start, i, out);
                }
                if sp > 0 {
                    sp -= 1;
                    mode = stack[sp];
                } else {
                    mode = PyMode::Root;
                }
            }
            PyMode::FStr {
                quote,
                triple,
                escapes,
            } => {
                let ch = bytes[i];
                if triple
                    && i + 2 < n
                    && ch == quote
                    && bytes[i + 1] == quote
                    && bytes[i + 2] == quote
                {
                    e.emit(i, i + 3, TokenKind::String);
                    i += 3;
                    if sp > 0 {
                        sp -= 1;
                        mode = stack[sp];
                    }
                    continue;
                }
                if !triple && ch == quote {
                    e.emit(i, i + 1, TokenKind::String);
                    i += 1;
                    if sp > 0 {
                        sp -= 1;
                        mode = stack[sp];
                    }
                    continue;
                }
                if !triple && ch == b'\n' {
                    i += 1;
                    if sp > 0 {
                        sp -= 1;
                        mode = stack[sp];
                    }
                    continue;
                }
                if (ch == b'{' || ch == b'}') && i + 1 < n && bytes[i + 1] == ch {
                    e.emit(i, i + 2, TokenKind::Escape);
                    i += 2;
                    continue;
                }
                if ch == b'{' {
                    e.emit(i, i + 1, TokenKind::Keyword);
                    i += 1;
                    if sp + 1 < stack.len() {
                        sp += 1;
                        stack[sp] = PyMode::Expr;
                        mode = PyMode::Expr;
                    }
                    continue;
                }
                if escapes && ch == b'\\' {
                    let esc_end = scan_escape(src, i);
                    e.emit(i, esc_end, TokenKind::Escape);
                    i = esc_end;
                    continue;
                }
                let start = i;
                loop {
                    i += 1;
                    if i >= n {
                        break;
                    }
                    let b = bytes[i];
                    if b == quote || (!triple && b == b'\n') || b == b'{' || b == b'}' {
                        break;
                    }
                    if escapes && b == b'\\' {
                        break;
                    }
                }
                e.emit(start, i, TokenKind::String);
            }
            PyMode::Root | PyMode::Expr | PyMode::NestedBrace => {
                let ch = bytes[i];
                match ch {
                    b'{' if mode != PyMode::Root => {
                        e.emit(i, i + 1, TokenKind::Punctuation);
                        i += 1;
                        if sp + 1 < stack.len() {
                            sp += 1;
                            stack[sp] = PyMode::NestedBrace;
                            mode = PyMode::NestedBrace;
                        }
                    }
                    b'}' if mode != PyMode::Root => {
                        let kind = if mode == PyMode::Expr {
                            TokenKind::Keyword
                        } else {
                            TokenKind::Punctuation
                        };
                        e.emit(i, i + 1, kind);
                        i += 1;
                        if sp > 0 {
                            sp -= 1;
                            mode = stack[sp];
                        }
                    }
                    b' ' | b'\t' | b'\n' | b'\r' => {
                        i += 1;
                        while i < n && matches!(bytes[i], b' ' | b'\t' | b'\n' | b'\r') {
                            i += 1;
                        }
                    }
                    b'#' => {
                        let end = match find_byte(&bytes[i + 1..], b'\n') {
                            Some(nl) => i + 1 + nl,
                            None => n,
                        };
                        emit_comment_with_todo(src, i, end, e);
                        i = end;
                    }
                    b'f' | b'F' | b'r' | b'R' | b'b' | b'B' | b'u' | b'U' => {
                        if let Some((next, pushed)) = try_py_prefixed_str(src, i, e) {
                            i = next;
                            if let Some(m) = pushed
                                && sp + 1 < stack.len()
                            {
                                sp += 1;
                                stack[sp] = m;
                                mode = m;
                            }
                        } else {
                            let start = i;
                            i += 1;
                            while i < n && is_ident_cont(bytes[i]) {
                                i += 1;
                            }
                            emit_py_ident(src, start, i, words, e);
                        }
                    }
                    b'"' | b'\'' => {
                        if i + 2 < n && bytes[i + 1] == ch && bytes[i + 2] == ch {
                            i = scan_string_delim(
                                src,
                                i,
                                i + 3,
                                &[ch, ch, ch],
                                STR_MULTILINE | STR_ESCAPES,
                                e,
                            );
                        } else {
                            i = scan_string_delim(src, i, i + 1, &[ch], STR_ESCAPES, e);
                        }
                    }
                    b'@' => {
                        i = try_prefix_ident(src, i, b"", TokenKind::Variable, e).unwrap_or(i + 1);
                    }
                    b'-' if i + 1 < n && bytes[i + 1] == b'>' => {
                        e.emit(i, i + 2, TokenKind::Operator);
                        i += 2;
                        if sp + 1 < stack.len() {
                            sp += 1;
                            stack[sp] = PyMode::TypeExpect;
                            mode = PyMode::TypeExpect;
                        }
                    }
                    b'.' => {
                        if i + 1 < n && is_digit(bytes[i + 1]) {
                            let end = scan_number(src, i);
                            e.emit(i, end, TokenKind::Number);
                            i = end;
                        } else if i + 2 < n && bytes[i + 1] == b'.' && bytes[i + 2] == b'.' {
                            e.emit(i, i + 3, TokenKind::Punctuation);
                            i += 3;
                        } else if i + 1 < n && bytes[i + 1] == b'.' {
                            e.emit(i, i + 2, TokenKind::Punctuation);
                            i += 2;
                        } else {
                            e.emit(i, i + 1, TokenKind::Punctuation);
                            i += 1;
                            if sp + 1 < stack.len() {
                                sp += 1;
                                stack[sp] = PyMode::AfterDot;
                                mode = PyMode::AfterDot;
                            }
                        }
                    }
                    b'0'..=b'9' => {
                        let end = scan_number(src, i);
                        e.emit(i, end, TokenKind::Number);
                        i = end;
                    }
                    c if is_ident_start(c) => {
                        let start = i;
                        i += 1;
                        while i < n && is_ident_cont(bytes[i]) {
                            i += 1;
                        }
                        if emit_py_ident(src, start, i, words, e) && sp + 1 < stack.len() {
                            sp += 1;
                            stack[sp] = PyMode::TypeExpect;
                            mode = PyMode::TypeExpect;
                        }
                    }
                    c if PY_PLAIN_PUNCT[c as usize] => {
                        let start = i;
                        i += 1;
                        if mode == PyMode::Root {
                            while i < n && PY_PLAIN_PUNCT[bytes[i] as usize] {
                                i += 1;
                            }
                        } else {
                            while i < n {
                                let b = bytes[i];
                                if !PY_PLAIN_PUNCT[b as usize] || matches!(b, b'{' | b'}') {
                                    break;
                                }
                                i += 1;
                            }
                        }
                        e.emit(start, i, TokenKind::Punctuation);
                    }
                    b'+' | b'-' | b'*' | b'/' | b'%' | b'&' | b'|' | b'^' | b'~' | b'!' | b'='
                    | b'<' | b'>' | b'?' => {
                        let start = i;
                        i += 1;
                        while i < n && PY_PLAIN_OPER[bytes[i] as usize] {
                            i += 1;
                        }
                        e.emit(start, i, TokenKind::Operator);
                    }
                    _ => {
                        i += 1;
                    }
                }
            }
        }
    }
}

/// Returns the Python grammar.
#[must_use]
pub fn py() -> &'static Grammar {
    static WORDS: OnceLock<WordTable> = OnceLock::new();
    PY_GRAM.get_or_init(|| {
        let words = WORDS.get_or_init(|| {
            build_word_table(
                "and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return try while with yield",
                "bool bytearray bytes complex dict float frozenset int list memoryview object range set slice str tuple type",
                "True False None Ellipsis NotImplemented",
                false,
            )
        });
        Grammar::new("py", &["python", "python3"], move |src, e| {
            scan_python(src, words, e);
        })
    })
}
