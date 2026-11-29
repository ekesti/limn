use std::sync::{Arc, OnceLock};

use crate::cursor::{
    Cursor, emit_comment_with_todo, find_byte, find_bytes, has_call_paren, is_ident_cont,
    is_ident_start,
};
use crate::lang::state_helpers::{
    CodeConfig, CodeFlags, InterpKind, build_code_grammar, build_word_table,
    scan_escaped_delim_string,
};
use crate::machine::{
    IdentFn, QuoteFlags, State, StateFlags, StateId, StateRule, StepResult, Transition,
    new_state_grammar,
};
use crate::{Emitter, Grammar, TokenKind};

static PY_GRAM: OnceLock<Grammar> = OnceLock::new();
static RB_GRAM: OnceLock<Grammar> = OnceLock::new();
static LUA_GRAM: OnceLock<Grammar> = OnceLock::new();
static NIX_GRAM: OnceLock<Grammar> = OnceLock::new();

/// Returns the Python grammar.
#[must_use]
pub fn python() -> &'static Grammar {
    PY_GRAM.get_or_init(build_python_grammar)
}

fn build_python_grammar() -> Grammar {
    const ST_PY_AFTER_DOT: StateId = 1;
    const ST_PY_EXPR: StateId = 2;
    const ST_PY_NESTED_BRACE: StateId = 3;
    const ST_PY_TYPE: StateId = 4;
    const ST_PY_FSTR_DOUBLE: StateId = 5;
    const ST_PY_FSTR_SINGLE: StateId = 6;
    const ST_PY_FSTR_TRI_DOUBLE: StateId = 7;
    const ST_PY_FSTR_TRI_SINGLE: StateId = 8;
    const ST_PY_RFSTR_DOUBLE: StateId = 9;
    const ST_PY_RFSTR_SINGLE: StateId = 10;
    const ST_PY_RFSTR_TRI_DOUBLE: StateId = 11;
    const ST_PY_RFSTR_TRI_SINGLE: StateId = 12;

    let words = build_word_table(
        "and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return try while with yield",
        "bool bytearray bytes complex dict float frozenset int list memoryview object range set slice str tuple type",
        "True False None Ellipsis NotImplemented",
        &[],
        false,
    );

    let base_rules = || -> Vec<StateRule> {
        vec![
            StateRule::line_comment("#", true),
            StateRule::custom("fFrRbBuU", |src, pos, _, e| {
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
                    return StepResult::MISS;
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
                        let end =
                            scan_py_raw_delim(bytes, body_start, close_delim.as_bytes(), triple);
                        e.emit(pos, end, TokenKind::String);
                        return StepResult::matched(end);
                    }
                    let end = scan_escaped_delim_string(
                        src,
                        pos,
                        body_start,
                        close_delim,
                        triple,
                        true,
                        e,
                    );
                    return StepResult::matched(end);
                }
                e.emit(pos, body_start, TokenKind::String);
                let target = match (is_r, triple, q) {
                    (true, true, b'"') => ST_PY_RFSTR_TRI_DOUBLE,
                    (true, true, _) => ST_PY_RFSTR_TRI_SINGLE,
                    (true, false, b'"') => ST_PY_RFSTR_DOUBLE,
                    (true, false, _) => ST_PY_RFSTR_SINGLE,
                    (false, true, b'"') => ST_PY_FSTR_TRI_DOUBLE,
                    (false, true, _) => ST_PY_FSTR_TRI_SINGLE,
                    (false, false, b'"') => ST_PY_FSTR_DOUBLE,
                    (false, false, _) => ST_PY_FSTR_SINGLE,
                };
                StepResult::matched(body_start).with_transition(Transition::Push, target)
            }),
            StateRule::triple_quoted_string(b'"', QuoteFlags::ESCAPES),
            StateRule::triple_quoted_string(b'\'', QuoteFlags::ESCAPES),
            StateRule::quoted_string(b'"', QuoteFlags::ESCAPES),
            StateRule::quoted_string(b'\'', QuoteFlags::ESCAPES),
            StateRule::prefix_ident(b'@', "", TokenKind::Variable),
            StateRule::literal("->", TokenKind::Operator, Transition::Push, ST_PY_TYPE),
            StateRule::literal("...", TokenKind::Punctuation, Transition::Stay, 0),
            StateRule::literal("..", TokenKind::Punctuation, Transition::Stay, 0),
            StateRule::literal(
                ".",
                TokenKind::Punctuation,
                Transition::Push,
                ST_PY_AFTER_DOT,
            ),
        ]
    };

    let mut expr_rules = vec![
        StateRule::literal(
            "{",
            TokenKind::Punctuation,
            Transition::Push,
            ST_PY_NESTED_BRACE,
        ),
        StateRule::literal("}", TokenKind::Keyword, Transition::Pop, 0),
    ];
    expr_rules.extend(base_rules());

    let mut nested_brace_rules = vec![
        StateRule::literal(
            "{",
            TokenKind::Punctuation,
            Transition::Push,
            ST_PY_NESTED_BRACE,
        ),
        StateRule::literal("}", TokenKind::Punctuation, Transition::Pop, 0),
    ];
    nested_brace_rules.extend(base_rules());

    let make_fstr_state = |delim: &str, multiline: bool, escapes: bool| -> State {
        let mut rules = vec![StateRule::literal(
            delim,
            TokenKind::String,
            Transition::Pop,
            0,
        )];
        if !multiline {
            rules.push(StateRule::literal(
                "\n",
                TokenKind::Plain,
                Transition::Pop,
                0,
            ));
        }
        rules.extend([
            StateRule::literal("{{", TokenKind::Escape, Transition::Stay, 0),
            StateRule::literal("}}", TokenKind::Escape, Transition::Stay, 0),
            StateRule::literal("{", TokenKind::Keyword, Transition::Push, ST_PY_EXPR),
        ]);
        if escapes {
            rules.push(StateRule::escape_rule(TokenKind::Escape));
        }
        State {
            default_kind: TokenKind::String,
            rules,
            ..State::new()
        }
    };

    let make_py_ident_hook = || -> IdentFn {
        Box::new(|src, start, end, wt, e| {
            let w = &src[start..end];
            let mut kind = match wt {
                Some(table) => table.lookup(w),
                None => TokenKind::Plain,
            };
            if kind == TokenKind::Plain && has_call_paren(src, end) {
                kind = TokenKind::Func;
            }
            if kind != TokenKind::Plain {
                e.emit(start, end, kind);
            }
            if kind == TokenKind::Keyword && w == "class" {
                return (end, Transition::Push, ST_PY_TYPE);
            }
            (end, Transition::Stay, 0)
        })
    };

    let code_flags = StateFlags::WHITESPACE
        .with(StateFlags::NUMBERS)
        .with(StateFlags::LEADING_DOT_NUM)
        .with(StateFlags::PUNCT)
        .with(StateFlags::OPERATORS)
        .with(StateFlags::IDENT_ENABLED)
        .with(StateFlags::IDENT_CALLS);

    let states = vec![
        // 0: ST_PY_ROOT
        State {
            flags: code_flags,
            words: Some(Arc::clone(&words)),
            ident_hook: Some(make_py_ident_hook()),
            rules: base_rules(),
            ..State::new()
        },
        // 1: ST_PY_AFTER_DOT
        State {
            flags: StateFlags::POP_ON_MISS
                .with(StateFlags::WHITESPACE)
                .with(StateFlags::IDENT_ENABLED),
            ident_hook: Some(Box::new(|src, start, end, _, e| {
                if has_call_paren(src, end) {
                    e.emit(start, end, TokenKind::Func);
                }
                (end, Transition::Pop, 0)
            })),
            ..State::new()
        },
        // 2: ST_PY_EXPR
        State {
            flags: code_flags,
            words: Some(Arc::clone(&words)),
            ident_hook: Some(make_py_ident_hook()),
            rules: expr_rules,
            ..State::new()
        },
        // 3: ST_PY_NESTED_BRACE
        State {
            flags: code_flags,
            words: Some(Arc::clone(&words)),
            ident_hook: Some(make_py_ident_hook()),
            rules: nested_brace_rules,
            ..State::new()
        },
        // 4: ST_PY_TYPE
        State {
            flags: StateFlags::POP_ON_MISS
                .with(StateFlags::WHITESPACE)
                .with(StateFlags::IDENT_ENABLED),
            words: Some(words),
            ident_hook: Some(Box::new(|src, start, end, wt, e| {
                let w = &src[start..end];
                let kind = match wt {
                    Some(table) => table.lookup(w),
                    None => TokenKind::Plain,
                };
                match kind {
                    TokenKind::Keyword => e.emit(start, end, TokenKind::Keyword),
                    TokenKind::Constant => e.emit(start, end, TokenKind::Constant),
                    _ => e.emit(start, end, TokenKind::Type),
                }
                (end, Transition::Pop, 0)
            })),
            ..State::new()
        },
        // 5..12: f-strings
        make_fstr_state("\"", false, true),
        make_fstr_state("'", false, true),
        make_fstr_state("\"\"\"", true, true),
        make_fstr_state("'''", true, true),
        make_fstr_state("\"", false, false),
        make_fstr_state("'", false, false),
        make_fstr_state("\"\"\"", true, false),
        make_fstr_state("'''", true, false),
    ];

    new_state_grammar("py", states, &["python", "python3"])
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

/// Returns the Ruby grammar.
#[must_use]
pub fn ruby() -> &'static Grammar {
    RB_GRAM.get_or_init(|| {
        build_code_grammar(
            "rb",
            CodeConfig {
                line_comments: &["#"],
                flags: CodeFlags::TODO.with(CodeFlags::ESCAPES),
                quotes: "\"'",
                multi_line_quotes: "\"'",
                raw_quotes: "'",
                interp: InterpKind::HashBrace,
                interp_quotes: "\"",
                extra_ident: "?!",
                keywords: "BEGIN END alias and begin break case class def defined? do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield require require_relative attr_reader attr_writer attr_accessor include extend prepend raise",
                constants: "true false nil self __FILE__ __LINE__ __ENCODING__",
                type_intro_keywords: "class module",
                extra_rules: Some(|| {
                    vec![
                        StateRule::custom("=:", |src, pos, line_start, e| {
                            try_ruby_custom(src, pos, line_start, e)
                        }),
                        StateRule::prefix_ident(b'$', "?!", TokenKind::Variable),
                        StateRule::prefix_ident(b'@', "?!", TokenKind::Variable),
                    ]
                }),
                ..CodeConfig::default()
            },
            &["ruby"],
        )
    })
}

fn try_ruby_custom(src: &str, pos: usize, line_start: bool, e: &mut Emitter<'_>) -> StepResult {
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
        return StepResult::matched(end);
    }
    if bytes[pos] == b':' && pos + 1 < n && is_ident_start(bytes[pos + 1]) {
        if pos > 0 && is_ident_cont(bytes[pos - 1]) {
            return StepResult::MISS;
        }
        if bytes[pos + 1] == b':' {
            return StepResult::MISS;
        }
        let mut end = pos + 2;
        while end < n && (is_ident_cont(bytes[end]) || matches!(bytes[end], b'?' | b'!')) {
            end += 1;
        }
        e.emit(pos, end, TokenKind::Constant);
        return StepResult::matched(end);
    }
    StepResult::MISS
}

/// Returns the Lua grammar.
#[must_use]
pub fn lua() -> &'static Grammar {
    LUA_GRAM.get_or_init(|| {
        build_code_grammar(
            "lua",
            CodeConfig {
                line_comments: &["--"],
                flags: CodeFlags::TODO.with(CodeFlags::ESCAPES),
                quotes: "\"'",
                keywords: "and break do else elseif end for function goto if in local not or repeat return then until while",
                constants: "true false nil",
                extra_rules: Some(|| {
                    vec![StateRule::custom("-[", |src, pos, _, e| {
                        try_lua_custom(src, pos, e)
                    })]
                }),
                ..CodeConfig::default()
            },
            &[],
        )
    })
}

fn try_lua_custom(src: &str, pos: usize, e: &mut Emitter<'_>) -> StepResult {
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
            return StepResult::matched(end);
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
            return StepResult::matched(end);
        }
    }
    StepResult::MISS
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

/// Returns the Nix expression grammar.
#[must_use]
pub fn nix() -> &'static Grammar {
    NIX_GRAM.get_or_init(|| {
        build_code_grammar(
            "nix",
            CodeConfig {
                line_comments: &["#"],
                block_open: "/*",
                block_close: "*/",
                flags: CodeFlags::TODO.with(CodeFlags::ESCAPES),
                quotes: "\"",
                multi_line_quotes: "\"",
                interp: InterpKind::DollarBrace,
                extra_ident: "-'",
                keywords: "assert else if import in inherit let or rec then with",
                constants: "true false null",
                extra_rules: Some(|| {
                    vec![StateRule::custom("'<./", |src, pos, _, e| {
                        try_nix_custom(src, pos, e)
                    })]
                }),
                ..CodeConfig::default()
            },
            &[],
        )
    })
}

fn try_nix_custom(src: &str, pos: usize, e: &mut Emitter<'_>) -> StepResult {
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
                return StepResult::matched(i);
            }
            if bytes[i] == b'$' && i + 1 < n && bytes[i + 1] == b'{' {
                if i > seg_start {
                    e.emit(seg_start, i, TokenKind::String);
                }
                e.emit(i, i + 2, TokenKind::Keyword);
                let mut cur = Cursor { src, pos: i + 2 };
                let closed = cur.scan_balanced(b'{', b'}', true);
                let expr_end = if closed { cur.pos - 1 } else { cur.pos };
                e.embed_grammar(src, i + 2, expr_end, Some(nix()), TokenKind::Plain);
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
        return StepResult::matched(n);
    }

    if bytes[pos] == b'<' && pos + 1 < n && is_ident_start(bytes[pos + 1]) {
        let mut end = pos + 1;
        while end < n && (is_ident_cont(bytes[end]) || matches!(bytes[end], b'-' | b'.' | b'/')) {
            end += 1;
        }
        if end < n && bytes[end] == b'>' {
            e.emit(pos, end + 1, TokenKind::String);
            return StepResult::matched(end + 1);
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
            return StepResult::matched(end);
        }
    }

    StepResult::MISS
}

const fn is_nix_path_byte(c: u8) -> bool {
    is_ident_cont(c) || matches!(c, b'/' | b'.' | b'-' | b'+')
}
