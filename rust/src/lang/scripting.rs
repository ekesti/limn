mod python;

pub use python::python;

use crate::cursor::{
    Cursor, emit_comment_with_todo, find_byte, find_bytes, is_ident_cont, is_ident_start,
};
use crate::lang::code::CustomScanner;
use crate::lang::specs_gen;
use crate::{Emitter, TokenKind};

fn try_ruby_custom(src: &str, pos: usize, line_start: bool, e: &mut Emitter<'_>) -> Option<usize> {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if line_start && bytes[pos..].starts_with(b"=begin") {
        let mut end = pos + 6;
        if let Some(idx) = find_bytes(&bytes[end..], b"\n=end") {
            end += idx + 5;
            if let Some(nl) = find_byte(&bytes[end..], b'\n') {
                end += nl;
            } else {
                end = n;
            }
        } else {
            end = n;
        }
        e.emit(pos, end, TokenKind::Comment);
        return Some(end);
    }
    if bytes[pos] == b':' && pos + 1 < n && is_ident_start(bytes[pos + 1]) {
        if pos > 0 && is_ident_cont(bytes[pos - 1]) {
            return None;
        }
        if bytes[pos + 1] == b':' {
            return None;
        }
        let mut end = pos + 2;
        while end < n && (is_ident_cont(bytes[end]) || matches!(bytes[end], b'?' | b'!')) {
            end += 1;
        }
        e.emit(pos, end, TokenKind::Constant);
        return Some(end);
    }
    None
}

fn scan_lua_long_bracket(bytes: &[u8], body_start: usize, eq: usize) -> usize {
    let mut close_seq = String::with_capacity(eq + 2);
    close_seq.push(']');
    for _ in 0..eq {
        close_seq.push('=');
    }
    close_seq.push(']');
    match find_bytes(&bytes[body_start..], close_seq.as_bytes()) {
        Some(idx) => body_start + idx + close_seq.len(),
        None => bytes.len(),
    }
}

fn try_lua_custom(src: &str, pos: usize, e: &mut Emitter<'_>) -> Option<usize> {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if bytes[pos..].starts_with(b"--[") {
        let mut eq = 0usize;
        let mut p = pos + 3;
        while p < n && bytes[p] == b'=' {
            eq += 1;
            p += 1;
        }
        if p < n && bytes[p] == b'[' {
            let end = scan_lua_long_bracket(bytes, p + 1, eq);
            emit_comment_with_todo(src, pos, end, e);
            return Some(end);
        }
    }
    if bytes[pos] == b'[' {
        let mut eq = 0usize;
        let mut p = pos + 1;
        while p < n && bytes[p] == b'=' {
            eq += 1;
            p += 1;
        }
        if p < n && bytes[p] == b'[' {
            let end = scan_lua_long_bracket(bytes, p + 1, eq);
            e.emit(pos, end, TokenKind::String);
            return Some(end);
        }
    }
    None
}

const fn is_nix_path_byte(c: u8) -> bool {
    is_ident_cont(c) || matches!(c, b'/' | b'.' | b'-' | b'+')
}

fn try_nix_custom(src: &str, pos: usize, e: &mut Emitter<'_>) -> Option<usize> {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if bytes[pos] == b'\'' && pos + 1 < n && bytes[pos + 1] == b'\'' {
        let mut i = pos + 2;
        let mut seg_start = pos;
        while i < n {
            if bytes[i] == b'\'' && i + 1 < n && bytes[i + 1] == b'\'' {
                if i + 2 < n && matches!(bytes[i + 2], b'\'' | b'$') {
                    if i > seg_start {
                        e.emit(seg_start, i, TokenKind::String);
                    }
                    e.emit(i, i + 3, TokenKind::Escape);
                    i += 3;
                    seg_start = i;
                    continue;
                }
                if i + 2 < n && bytes[i + 2] == b'\\' {
                    if i > seg_start {
                        e.emit(seg_start, i, TokenKind::String);
                    }
                    let esc_end = (i + 4).min(n);
                    e.emit(i, esc_end, TokenKind::Escape);
                    i = esc_end;
                    seg_start = i;
                    continue;
                }
                i += 2;
                e.emit(seg_start, i, TokenKind::String);
                return Some(i);
            }
            if bytes[i] == b'$' && i + 1 < n && bytes[i + 1] == b'{' {
                if i > seg_start {
                    e.emit(seg_start, i, TokenKind::String);
                }
                e.emit(i, i + 2, TokenKind::Keyword);
                let mut cur = Cursor { src, pos: i + 2 };
                let closed = cur.scan_balanced(b'{', b'}', true);
                let expr_end = if closed { cur.pos - 1 } else { cur.pos };
                e.embed_grammar(
                    src,
                    i + 2,
                    expr_end,
                    Some(specs_gen::nix()),
                    TokenKind::Plain,
                );
                if closed {
                    e.emit(expr_end, cur.pos, TokenKind::Keyword);
                }
                i = cur.pos;
                seg_start = i;
                continue;
            }
            i += 1;
        }
        e.emit(seg_start, n, TokenKind::String);
        return Some(n);
    }

    if bytes[pos] == b'<' && pos + 1 < n && is_ident_start(bytes[pos + 1]) {
        let mut end = pos + 1;
        while end < n && (is_ident_cont(bytes[end]) || matches!(bytes[end], b'-' | b'.' | b'/')) {
            end += 1;
        }
        if end < n && bytes[end] == b'>' {
            e.emit(pos, end + 1, TokenKind::String);
            return Some(end + 1);
        }
    }

    let is_rel = bytes[pos] == b'.'
        && pos + 1 < n
        && (bytes[pos + 1] == b'/'
            || (bytes[pos + 1] == b'.' && pos + 2 < n && bytes[pos + 2] == b'/'));
    let is_abs = bytes[pos] == b'/'
        && (pos == 0 || matches!(bytes[pos - 1], b' ' | b'\t' | b'\n' | b'=' | b'[' | b'('));
    if (is_rel || is_abs) && pos + 1 < n && !matches!(bytes[pos + 1], b'*' | b'/') {
        let mut end = pos + 1;
        while end < n && is_nix_path_byte(bytes[end]) {
            end += 1;
        }
        if end > pos + 1 && find_byte(&bytes[pos..end], b'/').is_some() {
            e.emit(pos, end, TokenKind::String);
            return Some(end);
        }
    }

    None
}

impl CustomScanner for specs_gen::Rb {
    const LEAD_BYTES: &'static [u8] = b"=:";

    fn scan(src: &str, pos: usize, line_start: bool, e: &mut Emitter<'_>) -> Option<usize> {
        try_ruby_custom(src, pos, line_start, e)
    }
}

impl CustomScanner for specs_gen::Lua {
    const LEAD_BYTES: &'static [u8] = b"-[";

    fn scan(src: &str, pos: usize, _line_start: bool, e: &mut Emitter<'_>) -> Option<usize> {
        try_lua_custom(src, pos, e)
    }
}

impl CustomScanner for specs_gen::Nix {
    const LEAD_BYTES: &'static [u8] = b"'<./";

    fn scan(src: &str, pos: usize, _line_start: bool, e: &mut Emitter<'_>) -> Option<usize> {
        try_nix_custom(src, pos, e)
    }
}
