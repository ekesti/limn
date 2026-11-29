use std::sync::OnceLock;

use crate::cursor::{
    Cursor, emit_comment_with_todo, find_byte, is_digit, is_ident_cont, is_ident_start,
    scan_escape, scan_number,
};
use crate::lang::regex::try_slash_regex;
use crate::lang::shared::{STR_ESCAPES, build_word_table, scan_string_delim};
use crate::{Emitter, Grammar, TokenKind, WordTable};

const JS_KEYWORDS: &str = "as async await break case catch class const continue debugger default delete do else enum export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield";
const TS_KEYWORDS: &str = "as async await break case catch class const continue debugger default delete do else enum export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield abstract asserts declare implements infer interface is keyof module namespace override private protected public readonly satisfies type using";
const TS_TYPES: &str = "any bigint boolean never number object string symbol unknown void";
const JS_CONSTS: &str = "true false null undefined NaN Infinity";

#[derive(Copy, Clone, PartialEq, Eq)]
enum JsMode {
    Expr,
    Val,
    AfterDot,
    ObjKey,
    ObjExpr,
    ObjVal,
    SwitchHead,
    SwitchExpr,
    SwitchVal,
    Template,
    TplExpr,
    TplVal,
    TypeName,
}

impl JsMode {
    #[inline]
    const fn is_expr(self) -> bool {
        matches!(
            self,
            Self::Expr | Self::ObjKey | Self::ObjExpr | Self::SwitchExpr | Self::TplExpr
        )
    }

    #[inline]
    const fn expr_pair(self) -> Self {
        match self {
            Self::ObjKey | Self::ObjExpr | Self::ObjVal => Self::ObjExpr,
            Self::SwitchExpr | Self::SwitchVal => Self::SwitchExpr,
            Self::TplExpr | Self::TplVal => Self::TplExpr,
            _ => Self::Expr,
        }
    }

    #[inline]
    const fn val_pair(self) -> Self {
        match self {
            Self::ObjKey | Self::ObjExpr | Self::ObjVal => Self::ObjVal,
            Self::SwitchExpr | Self::SwitchVal => Self::SwitchVal,
            Self::TplExpr | Self::TplVal => Self::TplVal,
            _ => Self::Val,
        }
    }
}

#[inline]
const fn is_js_ident_start(c: u8) -> bool {
    is_ident_start(c) || c == b'$'
}

#[inline]
const fn is_js_ident_cont(c: u8) -> bool {
    is_ident_cont(c) || c == b'$'
}

#[inline]
const fn is_js_punct(c: u8) -> bool {
    matches!(
        c,
        b'{' | b'}' | b'(' | b')' | b'[' | b']' | b'.' | b',' | b';' | b':'
    )
}

#[inline]
const fn is_js_oper(c: u8) -> bool {
    matches!(
        c,
        b'+' | b'-'
            | b'*'
            | b'/'
            | b'%'
            | b'&'
            | b'|'
            | b'^'
            | b'~'
            | b'!'
            | b'='
            | b'<'
            | b'>'
            | b'?'
    )
}

#[inline]
const fn is_js_plain_punct(mode: JsMode, c: u8) -> bool {
    match c {
        b':' => !matches!(mode, JsMode::ObjKey),
        b',' | b';' => matches!(
            mode,
            JsMode::Expr
                | JsMode::Val
                | JsMode::SwitchExpr
                | JsMode::SwitchVal
                | JsMode::TplExpr
                | JsMode::TplVal
        ),
        b')' | b']' => !matches!(mode, JsMode::Expr | JsMode::Val),
        _ => false,
    }
}

#[inline]
const fn is_js_plain_oper<const JSX: bool>(c: u8) -> bool {
    matches!(
        c,
        b'*' | b'%' | b'&' | b'|' | b'^' | b'~' | b'!' | b'>' | b'?'
    ) || (!JSX && c == b'<')
}

#[inline]
const fn pop_mode(stack: &[JsMode; 32], sp: &mut usize) -> JsMode {
    if *sp > 0 {
        *sp -= 1;
        stack[*sp]
    } else {
        JsMode::Expr
    }
}

#[inline]
const fn swap_mode(stack: &mut [JsMode; 32], sp: usize, target: JsMode) -> JsMode {
    stack[sp] = target;
    target
}

#[inline]
const fn push_mode(
    stack: &mut [JsMode; 32],
    sp: &mut usize,
    cur: JsMode,
    target: JsMode,
) -> JsMode {
    if *sp + 1 < stack.len() {
        *sp += 1;
        stack[*sp] = target;
        target
    } else {
        cur
    }
}

#[inline]
const fn swap_push_mode(
    stack: &mut [JsMode; 32],
    sp: &mut usize,
    ret_state: JsMode,
    target: JsMode,
) -> JsMode {
    stack[*sp] = ret_state;
    if *sp + 1 < stack.len() {
        *sp += 1;
        stack[*sp] = target;
        target
    } else {
        ret_state
    }
}

fn scan_js<const TYPED: bool, const JSX: bool>(src: &str, words: &WordTable, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if n == 0 {
        return;
    }

    let mut stack = [JsMode::Expr; 32];
    let mut sp = 0usize;
    let mut mode = JsMode::Expr;
    let mut i = 0usize;

    while i < n && !e.stopped() {
        match mode {
            JsMode::AfterDot => {
                while i < n && matches!(bytes[i], b' ' | b'\t' | b'\n' | b'\r') {
                    i += 1;
                }
                if i + 1 < n && bytes[i] == b'/' && (bytes[i + 1] == b'/' || bytes[i + 1] == b'*') {
                    if bytes[i + 1] == b'/' {
                        let end = match find_byte(&bytes[i + 2..], b'\n') {
                            Some(nl) => i + 2 + nl,
                            None => n,
                        };
                        emit_comment_with_todo(src, i, end, e);
                        i = end;
                    } else {
                        let mut cur = Cursor { src, pos: i + 2 };
                        cur.scan_until("*/");
                        emit_comment_with_todo(src, i, cur.pos, e);
                        i = cur.pos;
                    }
                    continue;
                }
                if i < n && is_js_ident_start(bytes[i]) {
                    let start = i;
                    i += 1;
                    while i < n && is_js_ident_cont(bytes[i]) {
                        i += 1;
                    }
                    if has_js_call_paren(src, i) || is_js_func_rhs(src, i) {
                        e.emit(start, i, TokenKind::Func);
                    }
                }
                mode = pop_mode(&stack, &mut sp);
            }
            JsMode::TypeName => {
                while i < n && matches!(bytes[i], b' ' | b'\t' | b'\n' | b'\r') {
                    i += 1;
                }
                if i < n && is_js_ident_start(bytes[i]) {
                    let start = i;
                    i += 1;
                    while i < n && is_js_ident_cont(bytes[i]) {
                        i += 1;
                    }
                    let out = match words.lookup(&src[start..i]) {
                        TokenKind::Keyword => TokenKind::Keyword,
                        TokenKind::Constant => TokenKind::Constant,
                        _ => TokenKind::Type,
                    };
                    e.emit(start, i, out);
                }
                mode = pop_mode(&stack, &mut sp);
            }
            JsMode::SwitchHead => {
                while i < n && matches!(bytes[i], b' ' | b'\t' | b'\n' | b'\r') {
                    i += 1;
                }
                if i >= n {
                    break;
                }
                let ch = bytes[i];
                if ch == b'/' && i + 1 < n && (bytes[i + 1] == b'/' || bytes[i + 1] == b'*') {
                    if bytes[i + 1] == b'/' {
                        let end = match find_byte(&bytes[i + 2..], b'\n') {
                            Some(nl) => i + 2 + nl,
                            None => n,
                        };
                        emit_comment_with_todo(src, i, end, e);
                        i = end;
                    } else {
                        let mut cur = Cursor { src, pos: i + 2 };
                        cur.scan_until("*/");
                        emit_comment_with_todo(src, i, cur.pos, e);
                        i = cur.pos;
                    }
                    continue;
                }
                if ch == b'(' {
                    e.emit(i, i + 1, TokenKind::Punctuation);
                    i += 1;
                    mode = push_mode(&mut stack, &mut sp, mode, JsMode::Expr);
                    continue;
                }
                if ch == b'{' {
                    e.emit(i, i + 1, TokenKind::Punctuation);
                    i += 1;
                    mode = swap_mode(&mut stack, sp, JsMode::SwitchExpr);
                    continue;
                }
                mode = pop_mode(&stack, &mut sp);
            }
            JsMode::Template => {
                let ch = bytes[i];
                if ch == b'`' {
                    e.emit(i, i + 1, TokenKind::String);
                    i += 1;
                    mode = pop_mode(&stack, &mut sp);
                    continue;
                }
                if ch == b'$' && i + 1 < n && bytes[i + 1] == b'{' {
                    e.emit(i, i + 2, TokenKind::Keyword);
                    i += 2;
                    mode = push_mode(&mut stack, &mut sp, mode, JsMode::TplExpr);
                    continue;
                }
                if ch == b'\\' {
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
                    if matches!(b, b'`' | b'$' | b'\\') {
                        break;
                    }
                }
                e.emit(start, i, TokenKind::String);
            }
            _ => {
                let ch = bytes[i];
                let expr_state = mode.expr_pair();
                let val_state = mode.val_pair();
                let is_expr = mode.is_expr();

                // Whitespace
                if matches!(ch, b' ' | b'\t' | b'\n' | b'\r') {
                    i += 1;
                    while i < n && matches!(bytes[i], b' ' | b'\t' | b'\n' | b'\r') {
                        i += 1;
                    }
                    continue;
                }

                // Leading dot float (must precede ... and .)
                if ch == b'.' && i + 1 < n && is_digit(bytes[i + 1]) {
                    let end = scan_number(src, i);
                    e.emit(i, end, TokenKind::Number);
                    i = end;
                    mode = swap_mode(&mut stack, sp, val_state);
                    continue;
                }

                // Comments and regex / division on '/'
                if ch == b'/' {
                    if i + 1 < n && bytes[i + 1] == b'/' {
                        let end = match find_byte(&bytes[i + 2..], b'\n') {
                            Some(nl) => i + 2 + nl,
                            None => n,
                        };
                        emit_comment_with_todo(src, i, end, e);
                        i = end;
                        continue;
                    }
                    if i + 1 < n && bytes[i + 1] == b'*' {
                        let mut cur = Cursor { src, pos: i + 2 };
                        cur.scan_until("*/");
                        emit_comment_with_todo(src, i, cur.pos, e);
                        i = cur.pos;
                        continue;
                    }
                    if is_expr && let Some(end) = try_slash_regex(src, i, false, b"dgimsuvy", e) {
                        i = end;
                        mode = swap_mode(&mut stack, sp, val_state);
                        continue;
                    }
                }

                // Strings & templates
                if ch == b'"' || ch == b'\'' {
                    i = scan_string_delim(src, i, i + 1, &[ch], STR_ESCAPES, e);
                    mode = swap_mode(&mut stack, sp, val_state);
                    continue;
                }
                if ch == b'`' {
                    e.emit(i, i + 1, TokenKind::String);
                    i += 1;
                    mode = swap_push_mode(&mut stack, &mut sp, val_state, JsMode::Template);
                    continue;
                }

                // Spread / Dot
                if ch == b'.' {
                    if i + 2 < n && bytes[i + 1] == b'.' && bytes[i + 2] == b'.' {
                        e.emit(i, i + 3, TokenKind::Punctuation);
                        i += 3;
                    } else {
                        e.emit(i, i + 1, TokenKind::Punctuation);
                        i += 1;
                        mode = swap_push_mode(&mut stack, &mut sp, val_state, JsMode::AfterDot);
                    }
                    continue;
                }

                // TS decorator
                if TYPED && ch == b'@' && i + 1 < n && is_ident_start(bytes[i + 1]) {
                    let mut end = i + 2;
                    while end < n && is_ident_cont(bytes[end]) {
                        end += 1;
                    }
                    e.emit(i, end, TokenKind::Variable);
                    i = end;
                    continue;
                }

                // JSX tags
                if JSX && ch == b'<' {
                    let is_try = if is_expr {
                        true
                    } else {
                        i + 1 < n && bytes[i + 1] == b'/'
                    };
                    if is_try {
                        let expr_lang = if TYPED { tsx() } else { jsx() };
                        if let Some(end) = try_jsx_tag(src, i, expr_lang, e) {
                            i = end;
                            mode = swap_mode(&mut stack, sp, val_state);
                            continue;
                        }
                    }
                }

                // Group openers
                if ch == b'(' || ch == b'[' {
                    e.emit(i, i + 1, TokenKind::Punctuation);
                    i += 1;
                    mode = swap_push_mode(&mut stack, &mut sp, val_state, JsMode::Expr);
                    continue;
                }
                if ch == b'{' {
                    e.emit(i, i + 1, TokenKind::Punctuation);
                    i += 1;
                    mode = swap_push_mode(&mut stack, &mut sp, val_state, JsMode::ObjKey);
                    continue;
                }

                // Mode-specific closers / separators
                match mode {
                    JsMode::Expr | JsMode::Val => {
                        if matches!(ch, b')' | b']' | b'}') {
                            e.emit(i, i + 1, TokenKind::Punctuation);
                            i += 1;
                            mode = pop_mode(&stack, &mut sp);
                            continue;
                        }
                    }
                    JsMode::ObjKey => match ch {
                        b',' | b';' => {
                            e.emit(i, i + 1, TokenKind::Punctuation);
                            i += 1;
                            continue;
                        }
                        b':' => {
                            e.emit(i, i + 1, TokenKind::Punctuation);
                            i += 1;
                            mode = swap_mode(&mut stack, sp, JsMode::ObjExpr);
                            continue;
                        }
                        b'}' => {
                            e.emit(i, i + 1, TokenKind::Punctuation);
                            i += 1;
                            mode = pop_mode(&stack, &mut sp);
                            continue;
                        }
                        _ => {}
                    },
                    JsMode::ObjExpr | JsMode::ObjVal => match ch {
                        b',' | b';' => {
                            e.emit(i, i + 1, TokenKind::Punctuation);
                            i += 1;
                            mode = swap_mode(&mut stack, sp, JsMode::ObjKey);
                            continue;
                        }
                        b'}' => {
                            e.emit(i, i + 1, TokenKind::Punctuation);
                            i += 1;
                            mode = pop_mode(&stack, &mut sp);
                            continue;
                        }
                        _ => {}
                    },
                    JsMode::SwitchExpr | JsMode::SwitchVal => {
                        if ch == b'}' {
                            e.emit(i, i + 1, TokenKind::Punctuation);
                            i += 1;
                            mode = pop_mode(&stack, &mut sp);
                            continue;
                        }
                    }
                    JsMode::TplExpr | JsMode::TplVal => {
                        if ch == b'}' {
                            e.emit(i, i + 1, TokenKind::Keyword);
                            i += 1;
                            mode = pop_mode(&stack, &mut sp);
                            continue;
                        }
                    }
                    JsMode::AfterDot | JsMode::SwitchHead | JsMode::Template | JsMode::TypeName => {
                    }
                }

                // Special operators
                if ch == b'=' && i + 1 < n && bytes[i + 1] == b'>' {
                    e.emit(i, i + 2, TokenKind::Keyword);
                    i += 2;
                    mode = swap_mode(&mut stack, sp, expr_state);
                    continue;
                }
                if (ch == b'+' && i + 1 < n && bytes[i + 1] == b'+')
                    || (ch == b'-' && i + 1 < n && bytes[i + 1] == b'-')
                {
                    e.emit(i, i + 2, TokenKind::Operator);
                    i += 2;
                    mode = swap_mode(&mut stack, sp, val_state);
                    continue;
                }

                // Identifiers
                if is_js_ident_start(ch) {
                    let start = i;
                    i += 1;
                    while i < n && is_js_ident_cont(bytes[i]) {
                        i += 1;
                    }
                    let w = &src[start..i];
                    if mode == JsMode::ObjKey {
                        if has_js_prop_colon(src, i) {
                            continue;
                        }
                        let kw_kind = words.lookup(w);
                        if kw_kind == TokenKind::Keyword && w == "switch" {
                            e.emit(start, i, TokenKind::Keyword);
                            mode = push_mode(&mut stack, &mut sp, mode, JsMode::SwitchHead);
                            continue;
                        }
                        if (kw_kind == TokenKind::Plain || !is_js_control_flow_with_paren(w))
                            && has_js_call_paren(src, i)
                        {
                            e.emit(start, i, TokenKind::Func);
                            mode = swap_mode(&mut stack, sp, val_state);
                            continue;
                        }
                    }

                    let mut kind = words.lookup(w);
                    if kind == TokenKind::Keyword {
                        e.emit(start, i, TokenKind::Keyword);
                        match w {
                            "switch" => {
                                mode = push_mode(&mut stack, &mut sp, mode, JsMode::SwitchHead);
                                continue;
                            }
                            "class" | "enum" | "extends" | "implements" | "new" | "instanceof" => {
                                mode = push_mode(&mut stack, &mut sp, mode, JsMode::TypeName);
                                continue;
                            }
                            "interface" | "type" | "as" | "satisfies" if TYPED => {
                                mode = push_mode(&mut stack, &mut sp, mode, JsMode::TypeName);
                                continue;
                            }
                            _ => {}
                        }
                        let next_mode = if can_js_keyword_precede_regex(w) {
                            expr_state
                        } else {
                            val_state
                        };
                        mode = swap_mode(&mut stack, sp, next_mode);
                        continue;
                    }
                    if kind == TokenKind::Plain
                        && (has_js_call_paren(src, i) || is_js_func_rhs(src, i))
                    {
                        kind = TokenKind::Func;
                    }
                    if kind != TokenKind::Plain {
                        e.emit(start, i, kind);
                    }
                    mode = swap_mode(&mut stack, sp, val_state);
                    continue;
                }

                // Numbers
                if is_digit(ch) {
                    let end = scan_number(src, i);
                    e.emit(i, end, TokenKind::Number);
                    i = end;
                    mode = swap_mode(&mut stack, sp, val_state);
                    continue;
                }

                // Fallback Punct
                if is_js_punct(ch) {
                    let start = i;
                    i += 1;
                    while i < n && is_js_plain_punct(mode, bytes[i]) {
                        i += 1;
                    }
                    e.emit(start, i, TokenKind::Punctuation);
                    mode = swap_mode(&mut stack, sp, expr_state);
                    continue;
                }

                // Fallback Oper
                if is_js_oper(ch) {
                    let start = i;
                    i += 1;
                    while i < n && is_js_plain_oper::<JSX>(bytes[i]) {
                        i += 1;
                    }
                    e.emit(start, i, TokenKind::Operator);
                    mode = swap_mode(&mut stack, sp, expr_state);
                    continue;
                }

                // Fallback Plain skip
                let start = i;
                i += 1;
                while i < n {
                    let b = bytes[i];
                    if matches!(b, b' ' | b'\t' | b'\n' | b'\r')
                        || is_js_ident_start(b)
                        || is_digit(b)
                        || is_js_punct(b)
                        || is_js_oper(b)
                        || matches!(b, b'"' | b'\'' | b'`')
                        || (TYPED && b == b'@')
                    {
                        break;
                    }
                    i += 1;
                }
                let _ = start;
            }
        }
    }
}

fn build_js_grammar<const TYPED: bool, const JSX: bool>(
    name: &'static str,
    aliases: &'static [&'static str],
    kw: &str,
    types: &str,
) -> Grammar {
    let words = build_word_table(kw, types, JS_CONSTS, false);
    Grammar::new(name, aliases, move |src, e| {
        scan_js::<TYPED, JSX>(src, &words, e);
    })
}

/// Returns the JavaScript grammar.
#[must_use]
pub fn js() -> &'static Grammar {
    static GRAM: OnceLock<Grammar> = OnceLock::new();
    GRAM.get_or_init(|| {
        build_js_grammar::<false, false>("js", &["javascript", "mjs", "cjs"], JS_KEYWORDS, "")
    })
}

/// Returns the TypeScript grammar.
#[must_use]
pub fn ts() -> &'static Grammar {
    static GRAM: OnceLock<Grammar> = OnceLock::new();
    GRAM.get_or_init(|| {
        build_js_grammar::<true, false>("ts", &["typescript", "mts", "cts"], TS_KEYWORDS, TS_TYPES)
    })
}

/// Returns the JSX grammar.
#[must_use]
pub fn jsx() -> &'static Grammar {
    static GRAM: OnceLock<Grammar> = OnceLock::new();
    GRAM.get_or_init(|| build_js_grammar::<false, true>("jsx", &[], JS_KEYWORDS, ""))
}

/// Returns the TSX grammar.
#[must_use]
pub fn tsx() -> &'static Grammar {
    static GRAM: OnceLock<Grammar> = OnceLock::new();
    GRAM.get_or_init(|| build_js_grammar::<true, true>("tsx", &[], TS_KEYWORDS, TS_TYPES))
}

fn is_js_control_flow_with_paren(w: &str) -> bool {
    matches!(
        w,
        "if" | "for"
            | "while"
            | "switch"
            | "catch"
            | "with"
            | "return"
            | "throw"
            | "typeof"
            | "await"
            | "yield"
            | "new"
            | "super"
            | "import"
            | "case"
    )
}

fn can_js_keyword_precede_regex(w: &str) -> bool {
    !matches!(w, "this" | "super" | "debugger")
}

const fn has_js_call_paren(src: &str, mut pos: usize) -> bool {
    let bytes = src.as_bytes();
    while pos < bytes.len() && matches!(bytes[pos], b' ' | b'\t') {
        pos += 1;
    }
    if pos + 1 < bytes.len() && bytes[pos] == b'?' && bytes[pos + 1] == b'.' {
        pos += 2;
        while pos < bytes.len() && matches!(bytes[pos], b' ' | b'\t') {
            pos += 1;
        }
    }
    pos < bytes.len() && bytes[pos] == b'('
}

const fn has_js_prop_colon(src: &str, mut pos: usize) -> bool {
    let bytes = src.as_bytes();
    while pos < bytes.len() && matches!(bytes[pos], b' ' | b'\t') {
        pos += 1;
    }
    if pos + 1 < bytes.len() && bytes[pos] == b'?' && bytes[pos + 1] == b':' {
        return true;
    }
    pos < bytes.len() && bytes[pos] == b':' && (pos + 1 >= bytes.len() || bytes[pos + 1] != b':')
}

const fn skip_js_non_code(bytes: &[u8], mut pos: usize, limit: usize) -> usize {
    let ch = bytes[pos];
    match ch {
        b'"' | b'\'' | b'`' => {
            pos += 1;
            while pos < limit {
                if bytes[pos] == b'\\' {
                    pos += 2;
                    continue;
                }
                if bytes[pos] == ch {
                    return pos + 1;
                }
                if bytes[pos] == b'\n' && ch != b'`' {
                    return pos;
                }
                pos += 1;
            }
            limit
        }
        b'/' => {
            if pos + 1 >= limit {
                return pos;
            }
            if bytes[pos + 1] == b'/' {
                pos += 2;
                while pos < limit && bytes[pos] != b'\n' {
                    pos += 1;
                }
                return pos;
            }
            if bytes[pos + 1] == b'*' {
                pos += 2;
                while pos + 1 < limit && (bytes[pos] != b'*' || bytes[pos + 1] != b'/') {
                    pos += 1;
                }
                if pos + 1 < limit {
                    return pos + 2;
                }
                return limit;
            }
            pos
        }
        _ => pos,
    }
}

fn is_js_func_rhs(src: &str, mut pos: usize) -> bool {
    let bytes = src.as_bytes();
    let limit = bytes.len().min(pos + 256);
    while pos < limit && matches!(bytes[pos], b' ' | b'\t') {
        pos += 1;
    }
    if pos + 1 >= limit || bytes[pos] != b'=' || matches!(bytes[pos + 1], b'=' | b'>') {
        return false;
    }
    pos += 1;
    while pos < limit && matches!(bytes[pos], b' ' | b'\t') {
        pos += 1;
    }
    if pos + 6 <= limit
        && &bytes[pos..pos + 5] == b"async"
        && matches!(bytes[pos + 5], b' ' | b'\t')
    {
        pos += 5;
        while pos < limit && matches!(bytes[pos], b' ' | b'\t') {
            pos += 1;
        }
    }
    if pos + 8 <= limit
        && &bytes[pos..pos + 8] == b"function"
        && (pos + 8 == bytes.len() || (!is_ident_cont(bytes[pos + 8]) && bytes[pos + 8] != b'$'))
    {
        return true;
    }

    if pos < limit && bytes[pos] == b'<' {
        pos += 1;
        let mut depth = 1usize;
        while pos < limit && depth > 0 {
            let next = skip_js_non_code(bytes, pos, limit);
            if next != pos {
                pos = next;
                continue;
            }
            match bytes[pos] {
                b'\n' | b';' | b'{' => return false,
                b'<' => depth += 1,
                b'>' if bytes[pos - 1] != b'=' => depth -= 1,
                _ => {}
            }
            pos += 1;
        }
        if depth != 0 {
            return false;
        }
        while pos < limit && matches!(bytes[pos], b' ' | b'\t') {
            pos += 1;
        }
    }

    if pos < limit && bytes[pos] == b'(' {
        pos += 1;
        let mut depth = 1usize;
        while pos < limit && depth > 0 {
            let next = skip_js_non_code(bytes, pos, limit);
            if next != pos {
                pos = next;
                continue;
            }
            match bytes[pos] {
                b';' => return false,
                b'(' => depth += 1,
                b')' => depth -= 1,
                _ => {}
            }
            pos += 1;
        }
        if depth != 0 {
            return false;
        }
        while pos < limit && matches!(bytes[pos], b' ' | b'\t') {
            pos += 1;
        }
        if pos + 1 < limit && bytes[pos] == b'=' && bytes[pos + 1] == b'>' {
            return true;
        }
        if pos < limit && bytes[pos] == b':' {
            pos += 1;
            let mut ret_depth = 0usize;
            while pos < limit {
                let next = skip_js_non_code(bytes, pos, limit);
                if next != pos {
                    pos = next;
                    continue;
                }
                match bytes[pos] {
                    b'\n' | b';' => return false,
                    b',' => {
                        if ret_depth == 0 {
                            return false;
                        }
                    }
                    b')' => {
                        if ret_depth == 0 {
                            return false;
                        }
                        ret_depth -= 1;
                    }
                    b'(' | b'[' | b'{' | b'<' => ret_depth += 1,
                    b']' | b'}' => ret_depth = ret_depth.saturating_sub(1),
                    b'>' if bytes[pos - 1] != b'=' => ret_depth = ret_depth.saturating_sub(1),
                    b'=' if pos + 1 < limit && bytes[pos + 1] == b'>' => return true,
                    _ => {}
                }
                pos += 1;
            }
        }
        return false;
    }

    if pos < limit && (is_ident_start(bytes[pos]) || bytes[pos] == b'$') {
        pos += 1;
        while pos < limit && (is_ident_cont(bytes[pos]) || bytes[pos] == b'$') {
            pos += 1;
        }
        while pos < limit && matches!(bytes[pos], b' ' | b'\t') {
            pos += 1;
        }
        return pos + 1 < limit && bytes[pos] == b'=' && bytes[pos + 1] == b'>';
    }
    false
}

fn try_jsx_tag(
    src: &str,
    pos: usize,
    expr_lang: &'static Grammar,
    e: &mut Emitter<'_>,
) -> Option<usize> {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if pos + 1 >= n {
        return None;
    }
    let next = bytes[pos + 1];
    if next != b'>' && next != b'/' && !is_ident_start(next) && next != b'$' {
        return None;
    }
    let mut cur = Cursor { src, pos };
    if cur.has_prefix("<>") {
        e.emit(pos, pos + 2, TokenKind::Punctuation);
        return Some(pos + 2);
    }
    if cur.has_prefix("</>") {
        e.emit(pos, pos + 3, TokenKind::Punctuation);
        return Some(pos + 3);
    }
    let is_close = next == b'/';
    let open_end = if is_close { pos + 2 } else { pos + 1 };
    let name_start = open_end;
    let mut name_end = name_start;
    while name_end < n && (is_ident_cont(bytes[name_end]) || matches!(bytes[name_end], b'.' | b'-'))
    {
        name_end += 1;
    }
    if name_end == name_start {
        return None;
    }
    e.emit(pos, open_end, TokenKind::Punctuation);
    if bytes[name_start].is_ascii_uppercase() {
        e.emit(name_start, name_end, TokenKind::Type);
    } else {
        e.emit(name_start, name_end, TokenKind::Variable);
    }
    cur.pos = name_end;
    if is_close {
        cur.skip_whitespace();
        if cur.peek() == b'>' {
            e.emit(cur.pos, cur.pos + 1, TokenKind::Punctuation);
            return Some(cur.pos + 1);
        }
        return Some(cur.pos);
    }

    while cur.pos < n {
        cur.skip_whitespace();
        if cur.eof() {
            return Some(cur.pos);
        }
        if cur.has_prefix("/>") {
            e.emit(cur.pos, cur.pos + 2, TokenKind::Punctuation);
            return Some(cur.pos + 2);
        }
        if cur.peek() == b'>' {
            e.emit(cur.pos, cur.pos + 1, TokenKind::Punctuation);
            return Some(cur.pos + 1);
        }
        if cur.peek() == b'{' {
            let open_pos = cur.pos;
            e.emit(open_pos, open_pos + 1, TokenKind::Punctuation);
            cur.pos += 1;
            let closed = cur.scan_balanced(b'{', b'}', true);
            let expr_end = if closed { cur.pos - 1 } else { cur.pos };
            e.embed(
                src,
                open_pos + 1,
                expr_end,
                Some(expr_lang),
                TokenKind::Plain,
            );
            if closed {
                e.emit(expr_end, cur.pos, TokenKind::Punctuation);
            }
            continue;
        }
        let attr_start = cur.pos;
        while cur.pos < n
            && (is_ident_cont(bytes[cur.pos]) || matches!(bytes[cur.pos], b'-' | b':'))
        {
            cur.pos += 1;
        }
        if cur.pos == attr_start {
            cur.pos += 1;
            continue;
        }
        e.emit(attr_start, cur.pos, TokenKind::Property);
        cur.skip_whitespace();
        if cur.peek() != b'=' {
            continue;
        }
        e.emit(cur.pos, cur.pos + 1, TokenKind::Operator);
        cur.pos += 1;
        cur.skip_whitespace();
        match cur.peek() {
            b'"' | b'\'' => {
                let q = cur.peek();
                let vs = cur.pos;
                cur.scan_quoted(q, false, false);
                e.emit(vs, cur.pos, TokenKind::String);
            }
            b'{' => {
                let open_pos = cur.pos;
                e.emit(open_pos, open_pos + 1, TokenKind::Punctuation);
                cur.pos += 1;
                let closed = cur.scan_balanced(b'{', b'}', true);
                let expr_end = if closed { cur.pos - 1 } else { cur.pos };
                e.embed(
                    src,
                    open_pos + 1,
                    expr_end,
                    Some(expr_lang),
                    TokenKind::Plain,
                );
                if closed {
                    e.emit(expr_end, cur.pos, TokenKind::Punctuation);
                }
            }
            _ => {}
        }
    }
    Some(cur.pos)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tokenize;

    #[test]
    fn js_regex_highlights_without_registry() {
        let src = "const re = /abc\\d+/gi;";
        let toks = tokenize(src, Some(js()), None);
        let kinds: Vec<(&str, TokenKind)> = toks.iter().map(|t| (t.text(src), t.kind)).collect();
        assert!(kinds.contains(&("/", TokenKind::Punctuation)));
        assert!(kinds.contains(&("abc", TokenKind::String)));
        assert!(kinds.contains(&("\\d", TokenKind::Escape)));
        assert!(kinds.contains(&("+", TokenKind::Operator)));
        assert!(kinds.contains(&("gi", TokenKind::Keyword)));
    }
}
