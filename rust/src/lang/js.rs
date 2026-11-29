use std::sync::{Arc, OnceLock};

use crate::cursor::{Cursor, is_ident_cont, is_ident_start};
use crate::lang::state_helpers::build_word_table;
use crate::machine::{
    CommentFlags, IdentFn, QuoteFlags, State, StateFlags, StateId, StateRule, StepResult,
    Transition, new_state_grammar,
};
use crate::{Emitter, Grammar, TokenKind};

const JS_KEYWORDS: &str = "as async await break case catch class const continue debugger default delete do else enum export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield";
const TS_KEYWORDS: &str = "as async await break case catch class const continue debugger default delete do else enum export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield abstract asserts declare implements infer interface is keyof module namespace override private protected public readonly satisfies type using";
const TS_TYPES: &str = "any bigint boolean never number object string symbol unknown void";
const JS_CONSTS: &str = "true false null undefined NaN Infinity";

const ST_JS_EXPR: StateId = 0;
const ST_JS_VAL: StateId = 1;
const ST_JS_AFTER_DOT: StateId = 2;
const ST_JS_OBJ_KEY: StateId = 3;
const ST_JS_OBJ_EXPR: StateId = 4;
const ST_JS_OBJ_VAL: StateId = 5;
const ST_JS_SWITCH_HEAD: StateId = 6;
const ST_JS_SWITCH_EXPR: StateId = 7;
const ST_JS_SWITCH_VAL: StateId = 8;
const ST_JS_TEMPLATE: StateId = 9;
const ST_JS_TPL_EXPR: StateId = 10;
const ST_JS_TPL_VAL: StateId = 11;
const ST_JS_TYPE_NAME: StateId = 12;

static JS_GRAM: OnceLock<Grammar> = OnceLock::new();
static TS_GRAM: OnceLock<Grammar> = OnceLock::new();
static JSX_GRAM: OnceLock<Grammar> = OnceLock::new();
static TSX_GRAM: OnceLock<Grammar> = OnceLock::new();

/// Returns the JavaScript grammar.
#[must_use]
pub fn js() -> &'static Grammar {
    JS_GRAM.get_or_init(|| {
        build_js_grammar(
            "js",
            JS_KEYWORDS,
            "",
            false,
            false,
            &["javascript", "mjs", "cjs"],
        )
    })
}

/// Returns the TypeScript grammar.
#[must_use]
pub fn ts() -> &'static Grammar {
    TS_GRAM.get_or_init(|| {
        build_js_grammar(
            "ts",
            TS_KEYWORDS,
            TS_TYPES,
            true,
            false,
            &["typescript", "mts", "cts"],
        )
    })
}

/// Returns the JSX grammar.
#[must_use]
pub fn jsx() -> &'static Grammar {
    JSX_GRAM.get_or_init(|| build_js_grammar("jsx", JS_KEYWORDS, "", false, true, &[]))
}

/// Returns the TSX grammar.
#[must_use]
pub fn tsx() -> &'static Grammar {
    TSX_GRAM.get_or_init(|| build_js_grammar("tsx", TS_KEYWORDS, TS_TYPES, true, true, &[]))
}

#[allow(clippy::too_many_lines)]
fn build_js_grammar(
    name: &str,
    keywords: &str,
    types: &str,
    typed: bool,
    is_jsx: bool,
    aliases: &[&str],
) -> Grammar {
    let words = build_word_table(keywords, types, JS_CONSTS, &[], false);

    let common_comments_and_strings = |val_state: StateId| -> Vec<StateRule> {
        let mut rules = vec![
            StateRule::line_comment("//", true),
            StateRule::block_comment("/*", "*/", CommentFlags::TODO),
            StateRule::quoted_string(b'"', QuoteFlags::ESCAPES)
                .with_transition(Transition::Swap, val_state),
            StateRule::quoted_string(b'\'', QuoteFlags::ESCAPES)
                .with_transition(Transition::Swap, val_state),
            StateRule::literal_swap_push("`", TokenKind::String, val_state, ST_JS_TEMPLATE),
            StateRule::literal("...", TokenKind::Punctuation, Transition::Stay, 0),
            StateRule::literal_swap_push(".", TokenKind::Punctuation, val_state, ST_JS_AFTER_DOT),
        ];
        if typed {
            rules.push(StateRule::prefix_ident(b'@', "", TokenKind::Variable));
        }
        rules
    };

    let expr_fn: fn() -> &'static Grammar = match (typed, is_jsx) {
        (true, true) => tsx,
        (true, false) => ts,
        (false, true) => jsx,
        (false, false) => js,
    };

    let add_expr_prefix_rules = |mut rules: Vec<StateRule>, val_state: StateId| -> Vec<StateRule> {
        rules.push(StateRule::custom("/", move |src, pos, _, e| {
            try_js_slash_regex(src, pos, val_state, e)
        }));
        if is_jsx {
            rules.push(StateRule::custom("<", move |src, pos, _, e| {
                try_jsx_tag(src, pos, val_state, expr_fn(), e)
            }));
        }
        rules
    };

    let add_val_prefix_rules = |mut rules: Vec<StateRule>, val_state: StateId| -> Vec<StateRule> {
        if is_jsx {
            rules.push(StateRule::custom("<", move |src, pos, _, e| {
                let bytes = src.as_bytes();
                if pos + 1 < bytes.len() && bytes[pos + 1] == b'/' {
                    return try_jsx_tag(src, pos, val_state, expr_fn(), e);
                }
                StepResult::MISS
            }));
        }
        rules
    };

    let group_open_rules = |val_state: StateId| -> Vec<StateRule> {
        vec![
            StateRule::literal_swap_push("(", TokenKind::Punctuation, val_state, ST_JS_EXPR),
            StateRule::literal_swap_push("[", TokenKind::Punctuation, val_state, ST_JS_EXPR),
            StateRule::literal_swap_push("{", TokenKind::Punctuation, val_state, ST_JS_OBJ_KEY),
        ]
    };

    let oper_rules = |expr_state: StateId, val_state: StateId| -> Vec<StateRule> {
        vec![
            StateRule::literal("=>", TokenKind::Keyword, Transition::Swap, expr_state),
            StateRule::literal("++", TokenKind::Operator, Transition::Swap, val_state),
            StateRule::literal("--", TokenKind::Operator, Transition::Swap, val_state),
        ]
    };

    let base_flags = StateFlags::WHITESPACE
        .with(StateFlags::NUMBERS)
        .with(StateFlags::LEADING_DOT_NUM)
        .with(StateFlags::PUNCT)
        .with(StateFlags::OPERATORS)
        .with(StateFlags::IDENT_ENABLED);

    let make_pair = |expr_state: StateId,
                     val_state: StateId,
                     is_expr: bool,
                     extra_rules: Vec<StateRule>|
     -> State {
        let mut rules = common_comments_and_strings(val_state);
        if is_expr {
            rules = add_expr_prefix_rules(rules, val_state);
        } else {
            rules = add_val_prefix_rules(rules, val_state);
        }
        rules.extend(group_open_rules(val_state));
        rules.extend(extra_rules);
        rules.extend(oper_rules(expr_state, val_state));

        State {
            flags: base_flags,
            num_action: Transition::Swap,
            num_target: val_state,
            punct_action: Transition::Swap,
            punct_target: expr_state,
            oper_action: Transition::Swap,
            oper_target: expr_state,
            words: Some(Arc::clone(&words)),
            extra_ident_bytes: String::from("$"),
            ident_hook: Some(make_js_ident_hook(val_state, expr_state, false, typed)),
            rules,
            ..State::new()
        }
    };

    let root_close = || -> Vec<StateRule> {
        vec![
            StateRule::literal(")", TokenKind::Punctuation, Transition::Pop, 0),
            StateRule::literal("]", TokenKind::Punctuation, Transition::Pop, 0),
            StateRule::literal("}", TokenKind::Punctuation, Transition::Pop, 0),
        ]
    };
    let obj_extra = || -> Vec<StateRule> {
        vec![
            StateRule::literal(",", TokenKind::Punctuation, Transition::Swap, ST_JS_OBJ_KEY),
            StateRule::literal(";", TokenKind::Punctuation, Transition::Swap, ST_JS_OBJ_KEY),
            StateRule::literal("}", TokenKind::Punctuation, Transition::Pop, 0),
        ]
    };
    let close_brace = || -> Vec<StateRule> {
        vec![StateRule::literal(
            "}",
            TokenKind::Punctuation,
            Transition::Pop,
            0,
        )]
    };
    let tpl_close = || -> Vec<StateRule> {
        vec![StateRule::literal(
            "}",
            TokenKind::Keyword,
            Transition::Pop,
            0,
        )]
    };

    let mut obj_key_rules = common_comments_and_strings(ST_JS_OBJ_VAL);
    obj_key_rules = add_expr_prefix_rules(obj_key_rules, ST_JS_OBJ_VAL);
    obj_key_rules.extend(group_open_rules(ST_JS_OBJ_VAL));
    obj_key_rules.extend([
        StateRule::literal(",", TokenKind::Punctuation, Transition::Stay, 0),
        StateRule::literal(";", TokenKind::Punctuation, Transition::Stay, 0),
        StateRule::literal(
            ":",
            TokenKind::Punctuation,
            Transition::Swap,
            ST_JS_OBJ_EXPR,
        ),
        StateRule::literal("}", TokenKind::Punctuation, Transition::Pop, 0),
    ]);
    obj_key_rules.extend(oper_rules(ST_JS_OBJ_EXPR, ST_JS_OBJ_VAL));

    let states = vec![
        // ST_JS_EXPR (0)
        make_pair(ST_JS_EXPR, ST_JS_VAL, true, root_close()),
        // ST_JS_VAL (1)
        make_pair(ST_JS_EXPR, ST_JS_VAL, false, root_close()),
        // ST_JS_AFTER_DOT (2)
        State {
            flags: StateFlags::POP_ON_MISS
                .with(StateFlags::WHITESPACE)
                .with(StateFlags::IDENT_ENABLED),
            extra_ident_bytes: String::from("$"),
            rules: vec![
                StateRule::line_comment("//", true),
                StateRule::block_comment("/*", "*/", CommentFlags::TODO),
            ],
            ident_hook: Some(Box::new(|src, start, end, _, e| {
                if has_js_call_paren(src, end) || is_js_func_rhs(src, end) {
                    e.emit(start, end, TokenKind::Func);
                }
                (end, Transition::Pop, 0)
            })),
            ..State::new()
        },
        // ST_JS_OBJ_KEY (3)
        State {
            flags: base_flags,
            num_action: Transition::Swap,
            num_target: ST_JS_OBJ_VAL,
            punct_action: Transition::Swap,
            punct_target: ST_JS_OBJ_EXPR,
            oper_action: Transition::Swap,
            oper_target: ST_JS_OBJ_EXPR,
            words: Some(Arc::clone(&words)),
            extra_ident_bytes: String::from("$"),
            ident_hook: Some(make_js_ident_hook(
                ST_JS_OBJ_VAL,
                ST_JS_OBJ_EXPR,
                true,
                typed,
            )),
            rules: obj_key_rules,
            ..State::new()
        },
        // ST_JS_OBJ_EXPR (4)
        make_pair(ST_JS_OBJ_EXPR, ST_JS_OBJ_VAL, true, obj_extra()),
        // ST_JS_OBJ_VAL (5)
        make_pair(ST_JS_OBJ_EXPR, ST_JS_OBJ_VAL, false, obj_extra()),
        // ST_JS_SWITCH_HEAD (6)
        State {
            flags: StateFlags::POP_ON_MISS.with(StateFlags::WHITESPACE),
            rules: vec![
                StateRule::line_comment("//", true),
                StateRule::block_comment("/*", "*/", CommentFlags::TODO),
                StateRule::literal("(", TokenKind::Punctuation, Transition::Push, ST_JS_EXPR),
                StateRule::literal(
                    "{",
                    TokenKind::Punctuation,
                    Transition::Swap,
                    ST_JS_SWITCH_EXPR,
                ),
            ],
            ..State::new()
        },
        // ST_JS_SWITCH_EXPR (7)
        make_pair(ST_JS_SWITCH_EXPR, ST_JS_SWITCH_VAL, true, close_brace()),
        // ST_JS_SWITCH_VAL (8)
        make_pair(ST_JS_SWITCH_EXPR, ST_JS_SWITCH_VAL, false, close_brace()),
        // ST_JS_TEMPLATE (9)
        State {
            default_kind: TokenKind::String,
            rules: vec![
                StateRule::literal("`", TokenKind::String, Transition::Pop, 0),
                StateRule::literal("${", TokenKind::Keyword, Transition::Push, ST_JS_TPL_EXPR),
                StateRule::escape_rule(TokenKind::Escape),
            ],
            ..State::new()
        },
        // ST_JS_TPL_EXPR (10)
        make_pair(ST_JS_TPL_EXPR, ST_JS_TPL_VAL, true, tpl_close()),
        // ST_JS_TPL_VAL (11)
        make_pair(ST_JS_TPL_EXPR, ST_JS_TPL_VAL, false, tpl_close()),
        // ST_JS_TYPE_NAME (12)
        State {
            flags: StateFlags::POP_ON_MISS
                .with(StateFlags::WHITESPACE)
                .with(StateFlags::IDENT_ENABLED),
            words: Some(words),
            extra_ident_bytes: String::from("$"),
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
    ];

    new_state_grammar(name, states, aliases)
}

fn make_js_ident_hook(
    val_state: StateId,
    expr_state: StateId,
    obj_key: bool,
    typed: bool,
) -> IdentFn {
    Box::new(move |src, start, end, words, e| {
        let w = &src[start..end];
        if obj_key {
            if has_js_prop_colon(src, end) {
                return (end, Transition::Stay, 0);
            }
            let kw_kind = match words {
                Some(wt) => wt.lookup(w),
                None => TokenKind::Plain,
            };
            if kw_kind == TokenKind::Keyword && w == "switch" {
                e.emit(start, end, TokenKind::Keyword);
                return (end, Transition::Push, ST_JS_SWITCH_HEAD);
            }
            if (kw_kind == TokenKind::Plain || !is_js_control_flow_with_paren(w))
                && has_js_call_paren(src, end)
            {
                e.emit(start, end, TokenKind::Func);
                return (end, Transition::Swap, val_state);
            }
        }

        let mut kind = match words {
            Some(wt) => wt.lookup(w),
            None => TokenKind::Plain,
        };
        if kind == TokenKind::Keyword {
            e.emit(start, end, TokenKind::Keyword);
            match w {
                "switch" => return (end, Transition::Push, ST_JS_SWITCH_HEAD),
                "class" | "enum" | "extends" | "implements" | "new" | "instanceof" => {
                    return (end, Transition::Push, ST_JS_TYPE_NAME);
                }
                "interface" | "type" | "as" | "satisfies" if typed => {
                    return (end, Transition::Push, ST_JS_TYPE_NAME);
                }
                _ => {}
            }
            if can_js_keyword_precede_regex(w) {
                return (end, Transition::Swap, expr_state);
            }
            return (end, Transition::Swap, val_state);
        }
        if kind == TokenKind::Plain && (has_js_call_paren(src, end) || is_js_func_rhs(src, end)) {
            kind = TokenKind::Func;
        }
        if kind != TokenKind::Plain {
            e.emit(start, end, kind);
        }
        (end, Transition::Swap, val_state)
    })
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

    // Optional TypeScript generic parameters: <T, U = () => void>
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
        // Optional TypeScript return type annotation: (x: T): R => ...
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

    // Single-parameter arrow without parens: x => ...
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

fn try_js_slash_regex(
    src: &str,
    pos: usize,
    val_state: StateId,
    e: &mut Emitter<'_>,
) -> StepResult {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = pos + 1;
    if i >= n || matches!(bytes[i], b'/' | b'*' | b'\n') {
        return StepResult::MISS;
    }
    let mut in_class = false;
    while i < n {
        let ch = bytes[i];
        if ch == b'\n' {
            return StepResult::MISS;
        }
        if ch == b'\\' {
            i += 2;
            continue;
        }
        if ch == b'[' {
            in_class = true;
            i += 1;
            continue;
        }
        if ch == b']' {
            in_class = false;
            i += 1;
            continue;
        }
        if ch == b'/' && !in_class {
            i += 1;
            while i < n && is_regex_flag_byte(bytes[i]) {
                i += 1;
            }
            e.embed(src, pos, i, "regex", TokenKind::String);
            return StepResult::matched(i).with_transition(Transition::Swap, val_state);
        }
        i += 1;
    }
    StepResult::MISS
}

const fn is_regex_flag_byte(ch: u8) -> bool {
    matches!(ch, b'd' | b'g' | b'i' | b'm' | b's' | b'u' | b'v' | b'y')
}

pub(super) fn try_jsx_tag(
    src: &str,
    pos: usize,
    val_state: StateId,
    expr_lang: &'static Grammar,
    e: &mut Emitter<'_>,
) -> StepResult {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if pos + 1 >= n {
        return StepResult::MISS;
    }
    let next = bytes[pos + 1];
    if next != b'>' && next != b'/' && !is_ident_start(next) && next != b'$' {
        return StepResult::MISS;
    }
    let mut cur = Cursor { src, pos };
    if cur.has_prefix("<>") {
        e.emit(pos, pos + 2, TokenKind::Punctuation);
        return StepResult::matched(pos + 2).with_transition(Transition::Swap, val_state);
    }
    if cur.has_prefix("</>") {
        e.emit(pos, pos + 3, TokenKind::Punctuation);
        return StepResult::matched(pos + 3).with_transition(Transition::Swap, val_state);
    }
    let is_close = next == b'/';
    if is_close {
        cur.pos += 2;
        e.emit(pos, pos + 2, TokenKind::Punctuation);
    } else {
        cur.pos += 1;
        e.emit(pos, pos + 1, TokenKind::Punctuation);
    }
    let name_start = cur.pos;
    while cur.pos < n && (is_ident_cont(bytes[cur.pos]) || matches!(bytes[cur.pos], b'.' | b'-')) {
        cur.pos += 1;
    }
    if cur.pos == name_start {
        return StepResult::MISS;
    }
    if bytes[name_start].is_ascii_uppercase() {
        e.emit(name_start, cur.pos, TokenKind::Type);
    } else {
        e.emit(name_start, cur.pos, TokenKind::Variable);
    }
    if is_close {
        cur.skip_whitespace();
        if cur.peek() == b'>' {
            e.emit(cur.pos, cur.pos + 1, TokenKind::Punctuation);
            return StepResult::matched(cur.pos + 1).with_transition(Transition::Swap, val_state);
        }
        return StepResult::matched(cur.pos).with_transition(Transition::Swap, val_state);
    }

    while cur.pos < n {
        cur.skip_whitespace();
        if cur.eof() {
            return StepResult::matched(cur.pos).with_transition(Transition::Swap, val_state);
        }
        if cur.has_prefix("/>") {
            e.emit(cur.pos, cur.pos + 2, TokenKind::Punctuation);
            return StepResult::matched(cur.pos + 2).with_transition(Transition::Swap, val_state);
        }
        if cur.peek() == b'>' {
            e.emit(cur.pos, cur.pos + 1, TokenKind::Punctuation);
            return StepResult::matched(cur.pos + 1).with_transition(Transition::Swap, val_state);
        }
        if cur.peek() == b'{' {
            let open_pos = cur.pos;
            e.emit(open_pos, open_pos + 1, TokenKind::Punctuation);
            cur.pos += 1;
            let closed = cur.scan_balanced(b'{', b'}', true);
            let expr_end = if closed { cur.pos - 1 } else { cur.pos };
            e.embed_grammar(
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
                e.embed_grammar(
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
    StepResult::matched(cur.pos).with_transition(Transition::Swap, val_state)
}
