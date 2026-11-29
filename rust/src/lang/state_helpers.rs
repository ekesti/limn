use std::sync::Arc;

use crate::cursor::{has_call_paren, scan_escape};
use crate::machine::{
    CommentFlags, IdentFn, QuoteFlags, State, StateFlags, StateId, StateRule, Transition,
    new_state_grammar,
};
use crate::{Emitter, Grammar, TokenKind, WordGroup, WordTable};

#[allow(dead_code)]
#[derive(Copy, Clone, Default, PartialEq, Eq)]
pub(super) enum InterpKind {
    #[default]
    None,
    DollarBrace,
    HashBrace,
    BackslashParen,
}

#[allow(dead_code)]
#[derive(Copy, Clone, Default, PartialEq, Eq)]
pub(super) struct CodeFlags(u8);

#[allow(dead_code)]
impl CodeFlags {
    pub(super) const NESTED_COMMENTS: Self = Self(1 << 0);
    pub(super) const TODO: Self = Self(1 << 1);
    pub(super) const TRIPLE_QUOTES: Self = Self(1 << 2);
    pub(super) const ESCAPES: Self = Self(1 << 3);
    pub(super) const FOLD_CASE: Self = Self(1 << 4);
    pub(super) const ARROW_RETURN_TYPE: Self = Self(1 << 5);
    pub(super) const MACRO_BANG: Self = Self(1 << 6);

    #[must_use]
    pub(super) const fn with(self, other: Self) -> Self {
        Self(self.0 | other.0)
    }

    #[must_use]
    pub(super) const fn contains(self, other: Self) -> bool {
        (self.0 & other.0) != 0
    }
}

#[allow(dead_code)]
#[derive(Copy, Clone, Default)]
pub(super) struct CodeConfig {
    pub line_comments: &'static [&'static str],
    pub block_open: &'static str,
    pub block_close: &'static str,
    pub flags: CodeFlags,
    pub quotes: &'static str,
    pub multi_line_quotes: &'static str,
    pub raw_quotes: &'static str,
    pub interp: InterpKind,
    pub interp_quotes: &'static str,
    pub keywords: &'static str,
    pub types: &'static str,
    pub constants: &'static str,
    pub type_intro_keywords: &'static str,
    pub extra_words: &'static [WordGroup<'static>],
    pub extra_ident: &'static str,
    pub extra_rules: Option<fn() -> Vec<StateRule>>,
}

#[cfg(any(
    feature = "lang-js",
    feature = "lang-clike",
    feature = "lang-scripting",
    feature = "lang-data"
))]
pub(super) fn build_word_table(
    keywords: &str,
    types: &str,
    constants: &str,
    extra: &[WordGroup<'_>],
    fold_case: bool,
) -> Arc<WordTable> {
    let mut groups = Vec::with_capacity(3 + extra.len());
    if !keywords.is_empty() {
        groups.push(WordGroup {
            kind: TokenKind::Keyword,
            words: keywords,
        });
    }
    if !types.is_empty() {
        groups.push(WordGroup {
            kind: TokenKind::Type,
            words: types,
        });
    }
    if !constants.is_empty() {
        groups.push(WordGroup {
            kind: TokenKind::Constant,
            words: constants,
        });
    }
    groups.extend_from_slice(extra);
    Arc::new(WordTable::new(fold_case, &groups))
}

#[allow(dead_code, clippy::too_many_lines)]
pub(super) fn build_code_grammar(name: &str, cfg: CodeConfig, aliases: &[&str]) -> Grammar {
    const ST_ROOT: StateId = 0;
    const ST_AFTER_DOT: StateId = 1;

    struct InterpTarget {
        quote: u8,
        triple: bool,
        str_state_id: StateId,
        close_delim: String,
        is_multiline: bool,
    }

    let fold_case = cfg.flags.contains(CodeFlags::FOLD_CASE);
    let words = build_word_table(
        cfg.keywords,
        cfg.types,
        cfg.constants,
        cfg.extra_words,
        fold_case,
    );

    let mut is_multi = [false; 256];
    let mut is_raw = [false; 256];
    let mut is_interp = [false; 256];
    for &b in cfg.multi_line_quotes.as_bytes() {
        is_multi[b as usize] = true;
    }
    for &b in cfg.raw_quotes.as_bytes() {
        is_raw[b as usize] = true;
    }
    if cfg.interp != InterpKind::None {
        let iq = if cfg.interp_quotes.is_empty() {
            cfg.quotes
        } else {
            cfg.interp_quotes
        };
        for &b in iq.as_bytes() {
            if !is_raw[b as usize] {
                is_interp[b as usize] = true;
            }
        }
    }

    let mut states = vec![State::new(), State::new()];

    let mut interp_expr_state: StateId = 0;
    let mut interp_nested_state: StateId = 0;
    let mut has_interp = false;
    let mut interp_targets: Vec<InterpTarget> = Vec::new();
    let triple_quotes = cfg.flags.contains(CodeFlags::TRIPLE_QUOTES);
    let escapes = cfg.flags.contains(CodeFlags::ESCAPES);

    for &q in cfg.quotes.as_bytes() {
        if !is_interp[q as usize] {
            continue;
        }
        if !has_interp {
            has_interp = true;
            interp_expr_state = states.len() as StateId;
            states.push(State::new());
            interp_nested_state = states.len() as StateId;
            states.push(State::new());
        }
        if triple_quotes {
            let sid = states.len() as StateId;
            states.push(State::new());
            let c = q as char;
            let mut close_delim = String::with_capacity(3);
            close_delim.push(c);
            close_delim.push(c);
            close_delim.push(c);
            interp_targets.push(InterpTarget {
                quote: q,
                triple: true,
                str_state_id: sid,
                close_delim,
                is_multiline: true,
            });
        }
        let sid = states.len() as StateId;
        states.push(State::new());
        interp_targets.push(InterpTarget {
            quote: q,
            triple: false,
            str_state_id: sid,
            close_delim: String::from(q as char),
            is_multiline: is_multi[q as usize],
        });
    }

    let has_type_intro = !cfg.type_intro_keywords.is_empty();
    let type_intro_words = has_type_intro.then(|| {
        Arc::new(WordTable::new(
            fold_case,
            &[WordGroup {
                kind: TokenKind::Keyword,
                words: cfg.type_intro_keywords,
            }],
        ))
    });

    let arrow_return_type = cfg.flags.contains(CodeFlags::ARROW_RETURN_TYPE);
    let macro_bang = cfg.flags.contains(CodeFlags::MACRO_BANG);
    let has_type_expect = has_type_intro || arrow_return_type;

    let mut st_type_expect: StateId = 0;
    if has_type_expect {
        st_type_expect = states.len() as StateId;
        states.push(State::new());
    }

    let extra_rules_fn = cfg.extra_rules;
    let build_base_rules = |extra_leading: Vec<StateRule>| -> Vec<StateRule> {
        let mut rules = extra_leading;
        if let Some(make_extra) = extra_rules_fn {
            rules.extend(make_extra());
        }

        let todo = cfg.flags.contains(CodeFlags::TODO);
        for &lc in cfg.line_comments {
            if !lc.is_empty() {
                rules.push(StateRule::line_comment(lc, todo));
            }
        }
        if !cfg.block_open.is_empty() {
            let mut cflags = CommentFlags::NONE;
            if cfg.flags.contains(CodeFlags::NESTED_COMMENTS) {
                cflags = cflags.with(CommentFlags::NESTED);
            }
            if todo {
                cflags = cflags.with(CommentFlags::TODO);
            }
            rules.push(StateRule::block_comment(
                cfg.block_open,
                cfg.block_close,
                cflags,
            ));
        }

        if triple_quotes {
            for &q in cfg.quotes.as_bytes() {
                if is_interp[q as usize] {
                    for it in &interp_targets {
                        if it.quote == q && it.triple {
                            rules.push(StateRule::literal(
                                &it.close_delim,
                                TokenKind::String,
                                Transition::Push,
                                it.str_state_id,
                            ));
                        }
                    }
                } else {
                    let mut qflags = QuoteFlags::NONE;
                    if is_raw[q as usize] {
                        qflags = qflags.with(QuoteFlags::RAW);
                    }
                    if escapes {
                        qflags = qflags.with(QuoteFlags::ESCAPES);
                    }
                    rules.push(StateRule::triple_quoted_string(q, qflags));
                }
            }
        }
        for &q in cfg.quotes.as_bytes() {
            if is_interp[q as usize] {
                for it in &interp_targets {
                    if it.quote == q && !it.triple {
                        rules.push(StateRule::literal(
                            &it.close_delim,
                            TokenKind::String,
                            Transition::Push,
                            it.str_state_id,
                        ));
                    }
                }
            } else {
                let mut qflags = QuoteFlags::NONE;
                if is_multi[q as usize] {
                    qflags = qflags.with(QuoteFlags::MULTILINE);
                }
                if is_raw[q as usize] {
                    qflags = qflags.with(QuoteFlags::RAW);
                }
                if escapes {
                    qflags = qflags.with(QuoteFlags::ESCAPES);
                }
                rules.push(StateRule::quoted_string(q, qflags));
            }
        }

        if arrow_return_type {
            rules.push(StateRule::literal(
                "->",
                TokenKind::Operator,
                Transition::Push,
                st_type_expect,
            ));
        }

        rules.push(StateRule::literal(
            "...",
            TokenKind::Punctuation,
            Transition::Stay,
            0,
        ));
        rules.push(StateRule::literal(
            "..",
            TokenKind::Punctuation,
            Transition::Stay,
            0,
        ));
        rules.push(StateRule::literal(
            ".",
            TokenKind::Punctuation,
            Transition::Push,
            ST_AFTER_DOT,
        ));
        rules
    };

    let make_root_hook = || -> Option<IdentFn> {
        if !has_type_expect && !macro_bang {
            return None;
        }
        let type_intro = type_intro_words.as_ref().map(Arc::clone);
        Some(Box::new(move |src, start, end, wt, e| {
            let bytes = src.as_bytes();
            if macro_bang
                && end < bytes.len()
                && bytes[end] == b'!'
                && (end + 1 >= bytes.len() || bytes[end + 1] != b'=')
            {
                e.emit(start, end + 1, TokenKind::Func);
                return (end + 1, Transition::Stay, 0);
            }
            let w = &src[start..end];
            let kind = match wt {
                Some(table) => table.lookup(w),
                None => TokenKind::Plain,
            };
            match kind {
                TokenKind::Keyword => {
                    e.emit(start, end, TokenKind::Keyword);
                    if let Some(intro) = type_intro.as_ref()
                        && intro.lookup(w) == TokenKind::Keyword
                    {
                        return (end, Transition::Push, st_type_expect);
                    }
                }
                TokenKind::Type | TokenKind::Constant => {
                    e.emit(start, end, kind);
                }
                TokenKind::Plain if has_call_paren(src, end) => {
                    e.emit(start, end, TokenKind::Func);
                }
                _ => {}
            }
            (end, Transition::Stay, 0)
        }))
    };

    let root_flags = StateFlags::WHITESPACE
        .with(StateFlags::NUMBERS)
        .with(StateFlags::LEADING_DOT_NUM)
        .with(StateFlags::PUNCT)
        .with(StateFlags::OPERATORS)
        .with(StateFlags::IDENT_ENABLED)
        .with(StateFlags::IDENT_CALLS);

    states[ST_ROOT as usize] = State {
        flags: root_flags,
        words: Some(Arc::clone(&words)),
        extra_ident_bytes: cfg.extra_ident.to_owned(),
        ident_hook: make_root_hook(),
        rules: build_base_rules(Vec::new()),
        ..State::new()
    };

    states[ST_AFTER_DOT as usize] = State {
        flags: StateFlags::POP_ON_MISS
            .with(StateFlags::WHITESPACE)
            .with(StateFlags::IDENT_ENABLED),
        extra_ident_bytes: cfg.extra_ident.to_owned(),
        ident_hook: Some(Box::new(|src, start, end, _, e| {
            if has_call_paren(src, end) {
                e.emit(start, end, TokenKind::Func);
            }
            (end, Transition::Pop, 0)
        })),
        ..State::new()
    };

    if has_interp {
        let (expr_brace_rules, nested_brace_rules) = if cfg.interp == InterpKind::BackslashParen {
            (
                vec![
                    StateRule::literal(
                        "(",
                        TokenKind::Punctuation,
                        Transition::Push,
                        interp_nested_state,
                    ),
                    StateRule::literal(")", TokenKind::Keyword, Transition::Pop, 0),
                ],
                vec![
                    StateRule::literal(
                        "(",
                        TokenKind::Punctuation,
                        Transition::Push,
                        interp_nested_state,
                    ),
                    StateRule::literal(")", TokenKind::Punctuation, Transition::Pop, 0),
                ],
            )
        } else {
            (
                vec![
                    StateRule::literal(
                        "{",
                        TokenKind::Punctuation,
                        Transition::Push,
                        interp_nested_state,
                    ),
                    StateRule::literal("}", TokenKind::Keyword, Transition::Pop, 0),
                ],
                vec![
                    StateRule::literal(
                        "{",
                        TokenKind::Punctuation,
                        Transition::Push,
                        interp_nested_state,
                    ),
                    StateRule::literal("}", TokenKind::Punctuation, Transition::Pop, 0),
                ],
            )
        };

        states[interp_expr_state as usize] = State {
            flags: root_flags,
            words: Some(Arc::clone(&words)),
            extra_ident_bytes: cfg.extra_ident.to_owned(),
            ident_hook: make_root_hook(),
            rules: build_base_rules(expr_brace_rules),
            ..State::new()
        };
        states[interp_nested_state as usize] = State {
            flags: root_flags,
            words: Some(Arc::clone(&words)),
            extra_ident_bytes: cfg.extra_ident.to_owned(),
            ident_hook: make_root_hook(),
            rules: build_base_rules(nested_brace_rules),
            ..State::new()
        };

        for it in interp_targets {
            let mut str_rules = vec![StateRule::literal(
                &it.close_delim,
                TokenKind::String,
                Transition::Pop,
                0,
            )];
            if !it.is_multiline {
                str_rules.push(StateRule::literal(
                    "\n",
                    TokenKind::Plain,
                    Transition::Pop,
                    0,
                ));
            }
            match cfg.interp {
                InterpKind::DollarBrace => str_rules.push(StateRule::literal(
                    "${",
                    TokenKind::Keyword,
                    Transition::Push,
                    interp_expr_state,
                )),
                InterpKind::HashBrace => str_rules.push(StateRule::literal(
                    "#{",
                    TokenKind::Keyword,
                    Transition::Push,
                    interp_expr_state,
                )),
                InterpKind::BackslashParen => str_rules.push(StateRule::literal(
                    "\\(",
                    TokenKind::Keyword,
                    Transition::Push,
                    interp_expr_state,
                )),
                InterpKind::None => {}
            }
            if escapes {
                str_rules.push(StateRule::escape_rule(TokenKind::Escape));
            }
            states[it.str_state_id as usize] = State {
                default_kind: TokenKind::String,
                rules: str_rules,
                ..State::new()
            };
        }
    }

    if has_type_expect {
        states[st_type_expect as usize] = State {
            flags: StateFlags::POP_ON_MISS
                .with(StateFlags::WHITESPACE)
                .with(StateFlags::IDENT_ENABLED),
            words: Some(words),
            extra_ident_bytes: cfg.extra_ident.to_owned(),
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
        };
    }

    new_state_grammar(name, states, aliases)
}

#[allow(dead_code)]
pub(super) fn scan_escaped_delim_string(
    src: &str,
    start: usize,
    body_pos: usize,
    close_delim: &str,
    multiline: bool,
    escapes: bool,
    e: &mut Emitter<'_>,
) -> usize {
    let bytes = src.as_bytes();
    let close_b = close_delim.as_bytes();
    let n = bytes.len();
    let mut i = body_pos;
    let mut seg_start = start;
    while i < n {
        let ch = bytes[i];
        if ch == b'\n' && !multiline {
            e.emit(seg_start, i, TokenKind::String);
            return i;
        }
        if bytes[i..].starts_with(close_b) {
            i += close_b.len();
            e.emit(seg_start, i, TokenKind::String);
            return i;
        }
        if ch == b'\\' {
            let esc_end = scan_escape(src, i);
            if escapes {
                if i > seg_start {
                    e.emit(seg_start, i, TokenKind::String);
                }
                e.emit(i, esc_end, TokenKind::Escape);
                seg_start = esc_end;
            }
            i = esc_end;
            continue;
        }
        i += 1;
    }
    e.emit(seg_start, n, TokenKind::String);
    n
}
