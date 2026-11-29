use crate::cursor::{Cursor, find_byte, find_bytes, is_ident_cont, is_ident_start, scan_escape};
use crate::lang::code::scan_escaped_delim_string;
use crate::{Emitter, Grammar, TokenKind};

pub fn scan_c_preprocessor(
    src: &str,
    pos: usize,
    self_grammar: &'static Grammar,
    e: &mut Emitter<'_>,
) -> Option<usize> {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut end = match find_byte(&bytes[pos + 1..], b'\n') {
        Some(nl) => pos + 1 + nl,
        None => n,
    };
    while end < n && end > pos && bytes[end - 1] == b'\\' {
        if let Some(nl) = find_byte(&bytes[end + 1..], b'\n') {
            end = end + 1 + nl;
        } else {
            end = n;
            break;
        }
    }

    let mut cur = pos + 1;
    while cur < end && matches!(bytes[cur], b' ' | b'\t') {
        cur += 1;
    }
    let kw_start = cur;
    while cur < end && is_ident_cont(bytes[cur]) {
        cur += 1;
    }
    if cur > kw_start {
        e.emit(pos, cur, TokenKind::Keyword);
        if &bytes[kw_start..cur] == b"include" {
            let mut rest = cur;
            while rest < end && matches!(bytes[rest], b' ' | b'\t') {
                rest += 1;
            }
            if rest < end
                && bytes[rest] == b'<'
                && let Some(close_idx) = find_byte(&bytes[rest..end], b'>')
            {
                e.emit(rest, rest + close_idx + 1, TokenKind::String);
                return Some(end);
            }
        }
    } else {
        e.emit(pos, pos + 1, TokenKind::Keyword);
    }
    if cur < end {
        e.embed_grammar(src, cur, end, Some(self_grammar), TokenKind::Plain);
    }
    Some(end)
}

pub fn try_cpp_raw_string(src: &str, pos: usize, e: &mut Emitter<'_>) -> Option<usize> {
    let bytes = src.as_bytes();
    if bytes[pos] != b'R' || pos + 1 >= bytes.len() || bytes[pos + 1] != b'"' {
        return None;
    }
    let paren = find_byte(&bytes[pos + 2..], b'(')?;
    if paren > 16 {
        return None;
    }
    let delim = &bytes[pos + 2..pos + 2 + paren];
    if delim
        .iter()
        .any(|&b| matches!(b, b' ' | b'\t' | b'\n' | b'\r' | b'\\' | b')'))
    {
        return None;
    }
    let mut close_seq = String::with_capacity(paren + 2);
    close_seq.push(')');
    close_seq.push_str(&src[pos + 2..pos + 2 + paren]);
    close_seq.push('"');
    let body_start = pos + 2 + paren + 1;
    let end = match find_bytes(&bytes[body_start..], close_seq.as_bytes()) {
        Some(idx) => body_start + idx + close_seq.len(),
        None => bytes.len(),
    };
    e.emit(pos, end, TokenKind::String);
    Some(end)
}

pub fn try_rust_string(src: &str, pos: usize, e: &mut Emitter<'_>) -> Option<usize> {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut p = pos;
    match bytes[p] {
        b'b' | b'c' => {
            p += 1;
            if p < n && bytes[p] == b'r' {
                p += 1;
            }
        }
        b'r' => p += 1,
        _ => {}
    }
    if p >= n {
        return None;
    }
    if bytes[pos] != b'r' && p == pos + 1 && bytes[p] == b'"' {
        return Some(scan_escaped_delim_string(
            src,
            pos,
            p + 1,
            "\"",
            true,
            true,
            e,
        ));
    }
    if bytes[p] == b'"' {
        let end = match find_byte(&bytes[p + 1..], b'"') {
            Some(idx) => p + 1 + idx + 1,
            None => n,
        };
        e.emit(pos, end, TokenKind::String);
        return Some(end);
    }
    if bytes[p] == b'#' {
        let mut hashes = 0usize;
        while p < n && bytes[p] == b'#' {
            hashes += 1;
            p += 1;
        }
        if p < n && bytes[p] == b'"' {
            let mut i = p + 1;
            while i < n {
                let Some(idx) = find_byte(&bytes[i..], b'"') else {
                    break;
                };
                let q_pos = i + idx + 1;
                if q_pos + hashes <= n && bytes[q_pos..q_pos + hashes].iter().all(|&b| b == b'#') {
                    let end = q_pos + hashes;
                    e.emit(pos, end, TokenKind::String);
                    return Some(end);
                }
                i = q_pos;
            }
            e.emit(pos, n, TokenKind::String);
            return Some(n);
        }
    }
    None
}

pub fn scan_rust_lifetime_or_char(src: &str, pos: usize, e: &mut Emitter<'_>) -> Option<usize> {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if pos + 1 >= n {
        e.emit(pos, n, TokenKind::Punctuation);
        return Some(n);
    }
    let next = bytes[pos + 1];
    if next == b'\\' {
        let esc_end = scan_escape(src, pos + 1);
        if esc_end < n && bytes[esc_end] == b'\'' {
            let end = esc_end + 1;
            e.emit(pos, pos + 1, TokenKind::String);
            e.emit(pos + 1, esc_end, TokenKind::Escape);
            e.emit(esc_end, end, TokenKind::String);
            return Some(end);
        }
        return Some(scan_escaped_delim_string(
            src,
            pos,
            pos + 1,
            "'",
            false,
            true,
            e,
        ));
    }
    for k in 1..=4 {
        if pos + 1 + k >= n || bytes[pos + 1 + k] == b'\n' {
            break;
        }
        if bytes[pos + 1 + k] == b'\'' {
            let end = pos + 2 + k;
            e.emit(pos, end, TokenKind::String);
            return Some(end);
        }
    }
    if is_ident_start(next) {
        let mut end = pos + 2;
        while end < n && is_ident_cont(bytes[end]) {
            end += 1;
        }
        if &bytes[pos + 1..end] == b"static" {
            e.emit(pos, end, TokenKind::Keyword);
        } else {
            e.emit(pos, end, TokenKind::Type);
        }
        return Some(end);
    }
    e.emit(pos, pos + 1, TokenKind::Punctuation);
    Some(pos + 1)
}

pub fn try_rust_custom(src: &str, pos: usize, e: &mut Emitter<'_>) -> Option<usize> {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if bytes[pos] == b'#'
        && pos + 1 < n
        && (bytes[pos + 1] == b'['
            || (bytes[pos + 1] == b'!' && pos + 2 < n && bytes[pos + 2] == b'['))
    {
        let mut cur = Cursor { src, pos: pos + 1 };
        if cur.peek() == b'!' {
            cur.pos += 1;
        }
        cur.pos += 1;
        cur.scan_balanced(b'[', b']', true);
        e.emit(pos, cur.pos, TokenKind::Variable);
        return Some(cur.pos);
    }
    None
}

pub fn try_zig_custom(src: &str, pos: usize, e: &mut Emitter<'_>) -> Option<usize> {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if bytes[pos] == b'\\' && pos + 1 < n && bytes[pos + 1] == b'\\' {
        let end = match find_byte(&bytes[pos + 2..], b'\n') {
            Some(nl) => pos + 2 + nl,
            None => n,
        };
        e.emit(pos, end, TokenKind::String);
        return Some(end);
    }
    if bytes[pos] == b'@' && pos + 1 < n && is_ident_start(bytes[pos + 1]) {
        let mut end = pos + 2;
        while end < n && is_ident_cont(bytes[end]) {
            end += 1;
        }
        e.emit(pos, end, TokenKind::Func);
        return Some(end);
    }
    None
}

pub fn try_php_tag(src: &str, pos: usize, e: &mut Emitter<'_>) -> Option<usize> {
    let rest = &src.as_bytes()[pos..];
    if rest.starts_with(b"<?php") {
        e.emit(pos, pos + 5, TokenKind::Keyword);
        return Some(pos + 5);
    }
    if rest.starts_with(b"<?=") {
        e.emit(pos, pos + 3, TokenKind::Keyword);
        return Some(pos + 3);
    }
    if rest.starts_with(b"?>") {
        e.emit(pos, pos + 2, TokenKind::Keyword);
        return Some(pos + 2);
    }
    None
}
