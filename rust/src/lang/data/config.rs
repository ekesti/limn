use std::sync::OnceLock;

use super::super::shared::{STR_ESCAPES, STR_MULTILINE, scan_string_delim};
use super::looks_like_number;
use crate::cursor::{
    Cursor, emit_comment_with_todo, find_byte, find_bytes, is_digit, is_ident_cont, is_ident_start,
};
use crate::{Emitter, Grammar, TokenKind};

static TOML_GRAM: OnceLock<Grammar> = OnceLock::new();
static INI_GRAM: OnceLock<Grammar> = OnceLock::new();
static CMAKE_GRAM: OnceLock<Grammar> = OnceLock::new();
static NGINX_GRAM: OnceLock<Grammar> = OnceLock::new();

fn scan_toml(src: &str, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    let mut line_start = true;
    let mut expect_val = false;
    let mut stack = [0u8; 32];
    let mut sp = 0usize;

    while i < n && !e.stopped() {
        let ch = bytes[i];
        if ch == b'\n' {
            line_start = true;
            if sp == 0 {
                expect_val = false;
            }
            i += 1;
        } else if matches!(ch, b' ' | b'\t' | b'\r') {
            i += 1;
        } else if ch == b'#' {
            let end = match find_byte(&bytes[i + 1..], b'\n') {
                Some(nl) => i + 1 + nl,
                None => n,
            };
            emit_comment_with_todo(src, i, end, e);
            i = end;
        } else if sp == 0 && line_start && !expect_val && ch == b'[' {
            let mut end = i + 1;
            while end < n && !matches!(bytes[end], b'\n' | b'#') {
                end += 1;
            }
            while end > i && matches!(bytes[end - 1], b' ' | b'\t') {
                end -= 1;
            }
            e.emit(i, end, TokenKind::Section);
            i = end;
            line_start = false;
        } else if ch == b'[' {
            e.emit(i, i + 1, TokenKind::Punctuation);
            if sp < stack.len() {
                stack[sp] = b'[';
                sp += 1;
            }
            expect_val = true;
            line_start = false;
            i += 1;
        } else if ch == b'{' {
            e.emit(i, i + 1, TokenKind::Punctuation);
            if sp < stack.len() {
                stack[sp] = b'{';
                sp += 1;
            }
            expect_val = false;
            line_start = false;
            i += 1;
        } else if matches!(ch, b']' | b'}') {
            e.emit(i, i + 1, TokenKind::Punctuation);
            sp = sp.saturating_sub(1);
            expect_val = sp > 0 && stack[sp - 1] == b'[';
            line_start = false;
            i += 1;
        } else if ch == b',' {
            e.emit(i, i + 1, TokenKind::Punctuation);
            expect_val = sp > 0 && stack[sp - 1] == b'[';
            line_start = false;
            i += 1;
        } else if ch == b'"' || ch == b'\'' {
            let raw = ch == b'\'';
            let triple = i + 2 < n && bytes[i + 1] == ch && bytes[i + 2] == ch;
            let start = i;
            if triple {
                i += 3;
                let close_seq = &bytes[start..start + 3];
                if let Some(idx) = find_bytes(&bytes[i..], close_seq) {
                    i += idx + 3;
                } else {
                    i = n;
                }
            } else {
                let mut cur = Cursor { src, pos: i };
                cur.scan_quoted(ch, false, raw);
                i = cur.pos;
            }
            let kind = if expect_val {
                TokenKind::String
            } else {
                TokenKind::Property
            };
            e.emit(start, i, kind);
            line_start = false;
        } else if ch == b'=' {
            e.emit(i, i + 1, TokenKind::Operator);
            i += 1;
            expect_val = true;
            line_start = false;
        } else if ch == b'.' {
            e.emit(i, i + 1, TokenKind::Punctuation);
            i += 1;
            line_start = false;
        } else if expect_val && is_digit(ch) {
            let s = i;
            while i < n
                && (bytes[i].is_ascii_hexdigit()
                    || matches!(
                        bytes[i],
                        b'.' | b'_' | b'-' | b':' | b'T' | b'Z' | b'+' | b'x' | b'o' | b'b'
                    ))
            {
                i += 1;
            }
            e.emit(s, i, TokenKind::Number);
            line_start = false;
        } else if expect_val && matches!(ch, b'+' | b'-') && i + 1 < n && is_digit(bytes[i + 1]) {
            let s = i;
            i += 1;
            while i < n && (is_digit(bytes[i]) || matches!(bytes[i], b'.' | b'_' | b'e' | b'E')) {
                i += 1;
            }
            e.emit(s, i, TokenKind::Number);
            line_start = false;
        } else if is_ident_start(ch) || (!expect_val && is_digit(ch)) {
            let s = i;
            i += 1;
            while i < n && (is_ident_cont(bytes[i]) || bytes[i] == b'-') {
                i += 1;
            }
            let w = &bytes[s..i];
            if !expect_val {
                e.emit(s, i, TokenKind::Property);
            } else if matches!(w, b"true" | b"false") {
                e.emit(s, i, TokenKind::Constant);
            } else if matches!(w, b"inf" | b"nan") {
                e.emit(s, i, TokenKind::Number);
            }
            line_start = false;
        } else {
            i += 1;
            line_start = false;
        }
    }
}

fn scan_ini(src: &str, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut pos = 0;
    while pos < n && !e.stopped() {
        let nl = find_byte(&bytes[pos..], b'\n');
        let end = match nl {
            Some(idx) => pos + idx,
            None => n,
        };
        let mut i = pos;
        while i < end && matches!(bytes[i], b' ' | b'\t') {
            i += 1;
        }
        if i < end {
            match bytes[i] {
                b'#' | b';' => emit_comment_with_todo(src, i, end, e),
                b'[' => e.emit(i, end, TokenKind::Section),
                _ => {
                    if let Some(eq) = bytes[i..end].iter().position(|&b| matches!(b, b'=' | b':'))
                        && eq > 0
                    {
                        let sep = i + eq;
                        let mut key_end = sep;
                        while key_end > i && matches!(bytes[key_end - 1], b' ' | b'\t') {
                            key_end -= 1;
                        }
                        e.emit(i, key_end, TokenKind::Property);
                        e.emit(sep, sep + 1, TokenKind::Operator);
                        let mut val = sep + 1;
                        while val < end && matches!(bytes[val], b' ' | b'\t') {
                            val += 1;
                        }
                        if val < end {
                            if matches!(bytes[val], b'"' | b'\'') {
                                e.emit(val, end, TokenKind::String);
                            } else {
                                let w = src[val..end].trim();
                                if matches!(w, "true" | "false" | "yes" | "no" | "on" | "off") {
                                    e.emit(val, val + w.len(), TokenKind::Constant);
                                } else if looks_like_number(w.as_bytes()) {
                                    e.emit(val, val + w.len(), TokenKind::Number);
                                } else {
                                    e.emit(val, end, TokenKind::String);
                                }
                            }
                        }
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

/// Returns the TOML grammar.
#[must_use]
pub fn toml() -> &'static Grammar {
    TOML_GRAM.get_or_init(|| Grammar::new("toml", &[], scan_toml))
}

/// Returns the INI / conf / dotenv grammar.
#[must_use]
pub fn ini() -> &'static Grammar {
    INI_GRAM.get_or_init(|| {
        Grammar::new(
            "ini",
            &["conf", "cfg", "properties", "dotenv", "env"],
            scan_ini,
        )
    })
}

fn is_cmake_keyword_lower(w: &[u8]) -> bool {
    matches!(
        w,
        b"add_compile_definitions"
            | b"add_compile_options"
            | b"add_custom_command"
            | b"add_custom_target"
            | b"add_definitions"
            | b"add_dependencies"
            | b"add_executable"
            | b"add_library"
            | b"add_link_options"
            | b"add_subdirectory"
            | b"add_test"
            | b"block"
            | b"break"
            | b"cmake_minimum_required"
            | b"cmake_policy"
            | b"configure_file"
            | b"continue"
            | b"else"
            | b"elseif"
            | b"endblock"
            | b"endforeach"
            | b"endfunction"
            | b"endif"
            | b"endmacro"
            | b"endwhile"
            | b"execute_process"
            | b"fetchcontent_declare"
            | b"fetchcontent_makeavailable"
            | b"file"
            | b"find_library"
            | b"find_package"
            | b"find_path"
            | b"find_program"
            | b"foreach"
            | b"function"
            | b"get_property"
            | b"if"
            | b"include"
            | b"include_directories"
            | b"install"
            | b"list"
            | b"macro"
            | b"mark_as_advanced"
            | b"math"
            | b"message"
            | b"option"
            | b"project"
            | b"return"
            | b"set"
            | b"set_property"
            | b"set_target_properties"
            | b"string"
            | b"target_compile_definitions"
            | b"target_compile_features"
            | b"target_compile_options"
            | b"target_include_directories"
            | b"target_link_directories"
            | b"target_link_libraries"
            | b"target_link_options"
            | b"target_sources"
            | b"unset"
            | b"while"
    )
}

fn is_cmake_keyword(w: &[u8]) -> bool {
    if w.len() > 32 {
        return false;
    }
    let mut buf = [0u8; 32];
    for (dst, &src) in buf.iter_mut().zip(w.iter()) {
        *dst = src.to_ascii_lowercase();
    }
    is_cmake_keyword_lower(&buf[..w.len()])
}

fn is_cmake_constant(w: &[u8]) -> bool {
    matches!(
        w,
        b"ON"
            | b"OFF"
            | b"TRUE"
            | b"FALSE"
            | b"YES"
            | b"NO"
            | b"NOTFOUND"
            | b"PUBLIC"
            | b"PRIVATE"
            | b"INTERFACE"
            | b"STATIC"
            | b"SHARED"
            | b"MODULE"
            | b"OBJECT"
            | b"IMPORTED"
            | b"REQUIRED"
            | b"QUIET"
            | b"CONFIG"
    )
}

fn is_nginx_keyword(w: &[u8]) -> bool {
    matches!(
        w,
        b"access_log"
            | b"add_header"
            | b"alias"
            | b"auth_basic"
            | b"autoindex"
            | b"client_max_body_size"
            | b"default_type"
            | b"deny"
            | b"error_log"
            | b"error_page"
            | b"events"
            | b"expires"
            | b"fastcgi_pass"
            | b"fastcgi_param"
            | b"gzip"
            | b"gzip_types"
            | b"http"
            | b"if"
            | b"include"
            | b"index"
            | b"keepalive_timeout"
            | b"limit_req"
            | b"limit_req_zone"
            | b"listen"
            | b"location"
            | b"log_format"
            | b"map"
            | b"pid"
            | b"proxy_buffering"
            | b"proxy_cache"
            | b"proxy_http_version"
            | b"proxy_pass"
            | b"proxy_read_timeout"
            | b"proxy_redirect"
            | b"proxy_set_header"
            | b"return"
            | b"rewrite"
            | b"root"
            | b"sendfile"
            | b"server"
            | b"server_name"
            | b"set"
            | b"ssl_certificate"
            | b"ssl_certificate_key"
            | b"ssl_ciphers"
            | b"ssl_protocols"
            | b"tcp_nodelay"
            | b"tcp_nopush"
            | b"try_files"
            | b"types"
            | b"upstream"
            | b"user"
            | b"worker_connections"
            | b"worker_processes"
    )
}

fn scan_dollar_brace_var(src: &str, mut i: usize, e: &mut Emitter<'_>) -> usize {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if i + 1 < n && bytes[i + 1] == b'{' {
        let mut cur = Cursor { src, pos: i + 2 };
        cur.scan_balanced(b'{', b'}', false);
        e.emit(i, cur.pos, TokenKind::Variable);
        return cur.pos;
    }
    if i + 1 < n && is_ident_start(bytes[i + 1]) {
        let s = i;
        i += 2;
        while i < n && is_ident_cont(bytes[i]) {
            i += 1;
        }
        e.emit(s, i, TokenKind::Variable);
        return i;
    }
    i + 1
}

const fn is_cmake_delim(c: u8) -> bool {
    matches!(
        c,
        b' ' | b'\t'
            | b'\r'
            | b'\n'
            | b'('
            | b')'
            | b'{'
            | b'}'
            | b'['
            | b']'
            | b';'
            | b'#'
            | b'"'
            | b'$'
    )
}

fn scan_cmake(src: &str, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    let mut paren_depth = 0usize;

    while i < n && !e.stopped() {
        match bytes[i] {
            b' ' | b'\t' | b'\r' | b'\n' => i += 1,
            b'#' => {
                let end = match find_byte(&bytes[i + 1..], b'\n') {
                    Some(nl) => i + 1 + nl,
                    None => n,
                };
                emit_comment_with_todo(src, i, end, e);
                i = end;
            }
            b'"' => {
                i = scan_string_delim(src, i, i + 1, b"\"", STR_MULTILINE | STR_ESCAPES, e);
            }
            b'(' => {
                e.emit(i, i + 1, TokenKind::Punctuation);
                paren_depth += 1;
                i += 1;
            }
            b')' => {
                e.emit(i, i + 1, TokenKind::Punctuation);
                paren_depth = paren_depth.saturating_sub(1);
                i += 1;
            }
            b'{' | b'}' | b'[' | b']' | b';' => {
                e.emit(i, i + 1, TokenKind::Punctuation);
                i += 1;
            }
            b'$' => {
                if bytes[i..].starts_with(b"$ENV{") {
                    let mut cur = Cursor { src, pos: i + 5 };
                    cur.scan_balanced(b'{', b'}', false);
                    e.emit(i, cur.pos, TokenKind::Variable);
                    i = cur.pos;
                } else if bytes[i..].starts_with(b"$CACHE{") {
                    let mut cur = Cursor { src, pos: i + 7 };
                    cur.scan_balanced(b'{', b'}', false);
                    e.emit(i, cur.pos, TokenKind::Variable);
                    i = cur.pos;
                } else {
                    i = scan_dollar_brace_var(src, i, e);
                }
            }
            _ => {
                let s = i;
                while i < n && !is_cmake_delim(bytes[i]) {
                    i += 1;
                }
                let w = &bytes[s..i];
                if paren_depth == 0 {
                    if is_cmake_keyword(w) {
                        e.emit(s, i, TokenKind::Keyword);
                    } else {
                        let mut k = i;
                        while k < n && matches!(bytes[k], b' ' | b'\t') {
                            k += 1;
                        }
                        if k < n && bytes[k] == b'(' {
                            e.emit(s, i, TokenKind::Func);
                        }
                    }
                } else if is_cmake_constant(w) {
                    e.emit(s, i, TokenKind::Constant);
                } else if looks_like_number(w) {
                    e.emit(s, i, TokenKind::Number);
                }
            }
        }
    }
}

const fn is_nginx_delim(c: u8) -> bool {
    matches!(
        c,
        b' ' | b'\t'
            | b'\r'
            | b'\n'
            | b';'
            | b'{'
            | b'}'
            | b'('
            | b')'
            | b'"'
            | b'\''
            | b'$'
            | b'#'
    )
}

fn scan_nginx(src: &str, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    let mut dir_pos = true;

    while i < n && !e.stopped() {
        match bytes[i] {
            b' ' | b'\t' | b'\r' | b'\n' => i += 1,
            b'#' => {
                let end = match find_byte(&bytes[i + 1..], b'\n') {
                    Some(nl) => i + 1 + nl,
                    None => n,
                };
                emit_comment_with_todo(src, i, end, e);
                i = end;
            }
            b';' | b'{' | b'}' => {
                e.emit(i, i + 1, TokenKind::Punctuation);
                dir_pos = true;
                i += 1;
            }
            b'(' | b')' => {
                e.emit(i, i + 1, TokenKind::Punctuation);
                dir_pos = false;
                i += 1;
            }
            q @ (b'"' | b'\'') => {
                i = scan_string_delim(src, i, i + 1, &[q], STR_ESCAPES, e);
                dir_pos = false;
            }
            b'$' => {
                i = scan_dollar_brace_var(src, i, e);
                dir_pos = false;
            }
            b'~' => {
                let end = if i + 1 < n && bytes[i + 1] == b'*' {
                    i + 2
                } else {
                    i + 1
                };
                e.emit(i, end, TokenKind::Operator);
                dir_pos = false;
                i = end;
            }
            b'^' => {
                if i + 1 < n && bytes[i + 1] == b'~' {
                    e.emit(i, i + 2, TokenKind::Operator);
                    dir_pos = false;
                    i += 2;
                } else {
                    while i < n && !is_nginx_delim(bytes[i]) {
                        i += 1;
                    }
                    dir_pos = false;
                }
            }
            b'=' => {
                e.emit(i, i + 1, TokenKind::Operator);
                dir_pos = false;
                i += 1;
            }
            _ => {
                let s = i;
                while i < n && !is_nginx_delim(bytes[i]) {
                    i += 1;
                }
                let w = &bytes[s..i];
                if dir_pos {
                    if is_nginx_keyword(w) {
                        e.emit(s, i, TokenKind::Keyword);
                    }
                    dir_pos = false;
                } else if matches!(
                    w,
                    b"on" | b"off" | b"permanent" | b"redirect" | b"last" | b"break"
                ) {
                    e.emit(s, i, TokenKind::Constant);
                } else if looks_like_number(w) {
                    e.emit(s, i, TokenKind::Number);
                }
            }
        }
    }
}

/// Returns the CMake grammar.
#[must_use]
pub fn cmake() -> &'static Grammar {
    CMAKE_GRAM.get_or_init(|| Grammar::new("cmake", &[], scan_cmake))
}

/// Returns the Nginx configuration grammar.
#[must_use]
pub fn nginx() -> &'static Grammar {
    NGINX_GRAM.get_or_init(|| Grammar::new("nginx", &["nginxconf"], scan_nginx))
}
