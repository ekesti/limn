use std::sync::Arc;

use crate::cursor::{
    Cursor, emit_comment_with_todo, find_byte, find_bytes, has_call_paren, is_digit, is_ident_cont,
    is_ident_start, scan_escape, scan_number,
};
use crate::{Emitter, Grammar, TokenKind, WordTable};

/// Identifies a state inside a [`Grammar`] state machine. State `0` is always
/// initial.
pub type StateId = u8;

/// Selects how the state stack updates after matching a rule or token class.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub enum Transition {
    #[default]
    Stay,
    Push,
    Pop,
    Swap,
    /// Replaces top of stack with `return_state`, then pushes `target`.
    SwapPush,
}

/// Result returned by a custom [`StepFn`] rule.
#[derive(Copy, Clone, Debug, Default)]
pub struct StepResult {
    pub end: usize,
    pub action: Transition,
    pub target: StateId,
    pub return_state: StateId,
    pub ok: bool,
}

impl StepResult {
    /// Failed / non-matching step result.
    pub const MISS: Self = Self {
        end: 0,
        action: Transition::Stay,
        target: 0,
        return_state: 0,
        ok: false,
    };

    /// Successful match ending at `end` with [`Transition::Stay`].
    #[must_use]
    pub const fn matched(end: usize) -> Self {
        Self {
            end,
            action: Transition::Stay,
            target: 0,
            return_state: 0,
            ok: true,
        }
    }

    /// Sets the transition action and target state.
    #[must_use]
    pub const fn with_transition(mut self, action: Transition, target: StateId) -> Self {
        self.action = action;
        self.target = target;
        self
    }
}

/// Custom byte-dispatched scanner rule invoked at `pos`.
pub type StepFn = Arc<dyn Fn(&str, usize, bool, &mut Emitter<'_>) -> StepResult + Send + Sync>;

/// Identifier classifier/hook invoked for `src[start..end]`.
pub type IdentFn = Box<
    dyn Fn(&str, usize, usize, Option<&WordTable>, &mut Emitter<'_>) -> (usize, Transition, StateId)
        + Send
        + Sync,
>;

/// Bitflags for comment scanning rules.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub struct CommentFlags(u8);

impl CommentFlags {
    pub const NONE: Self = Self(0);
    pub const NESTED: Self = Self(1 << 0);
    pub const TODO: Self = Self(1 << 1);

    /// Combines two flag sets.
    #[must_use]
    pub const fn with(self, other: Self) -> Self {
        Self(self.0 | other.0)
    }

    #[must_use]
    const fn contains(self, other: Self) -> bool {
        (self.0 & other.0) != 0
    }
}

/// Bitflags for quoted string scanning rules.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub struct QuoteFlags(u8);

impl QuoteFlags {
    pub const NONE: Self = Self(0);
    pub const MULTILINE: Self = Self(1 << 0);
    pub const RAW: Self = Self(1 << 1);
    pub const ESCAPES: Self = Self(1 << 2);

    /// Combines two flag sets.
    #[must_use]
    pub const fn with(self, other: Self) -> Self {
        Self(self.0 | other.0)
    }

    #[must_use]
    const fn contains(self, other: Self) -> bool {
        (self.0 & other.0) != 0
    }
}

/// Bitflags enabling built-in token classes inside a [`State`].
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub struct StateFlags(u16);

impl StateFlags {
    pub const NONE: Self = Self(0);
    pub const POP_ON_MISS: Self = Self(1 << 0);
    pub const WHITESPACE: Self = Self(1 << 1);
    pub const NUMBERS: Self = Self(1 << 2);
    pub const LEADING_DOT_NUM: Self = Self(1 << 3);
    pub const PUNCT: Self = Self(1 << 4);
    pub const OPERATORS: Self = Self(1 << 5);
    pub const IDENT_ENABLED: Self = Self(1 << 6);
    pub const IDENT_CALLS: Self = Self(1 << 7);

    /// Combines two flag sets.
    #[must_use]
    pub const fn with(self, other: Self) -> Self {
        Self(self.0 | other.0)
    }

    #[must_use]
    const fn contains(self, other: Self) -> bool {
        (self.0 & other.0) != 0
    }
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum RuleKind {
    Literal,
    LineComment,
    BlockComment,
    Quoted,
    TripleQuoted,
    Escape,
    PrefixIdent,
    LeadingDotNum,
    Custom,
    LineStart,
}

/// A single byte-dispatched match rule within a [`State`].
#[derive(Clone)]
pub struct StateRule {
    kind: RuleKind,
    first_bytes: String,
    lit: String,
    close: String,
    token_kind: TokenKind,
    action: Transition,
    target: StateId,
    ret_state: StateId,
    comment_flags: CommentFlags,
    quote_flags: QuoteFlags,
    fn_rule: Option<StepFn>,
}

impl StateRule {
    fn base(kind: RuleKind, first_bytes: impl Into<String>) -> Self {
        Self {
            kind,
            first_bytes: first_bytes.into(),
            lit: String::new(),
            close: String::new(),
            token_kind: TokenKind::Plain,
            action: Transition::Stay,
            target: 0,
            ret_state: 0,
            comment_flags: CommentFlags::NONE,
            quote_flags: QuoteFlags::NONE,
            fn_rule: None,
        }
    }

    /// Matches an exact non-empty literal string and emits `kind` (if !=
    /// `Plain`).
    #[must_use]
    pub fn literal(lit: &str, kind: TokenKind, action: Transition, target: StateId) -> Self {
        let mut r = Self::base(RuleKind::Literal, &lit[..1]);
        lit.clone_into(&mut r.lit);
        r.token_kind = kind;
        r.action = action;
        r.target = target;
        r
    }

    /// Matches `lit`, emits `kind`, replaces top of stack with `return_state`,
    /// and pushes `target`.
    #[must_use]
    pub fn literal_swap_push(
        lit: &str,
        kind: TokenKind,
        return_state: StateId,
        target: StateId,
    ) -> Self {
        let mut r = Self::literal(lit, kind, Transition::SwapPush, target);
        r.ret_state = return_state;
        r
    }

    /// Matches a line comment starting with `prefix` up to `'\n'`.
    #[must_use]
    pub fn line_comment(prefix: &str, todo: bool) -> Self {
        let mut r = Self::base(RuleKind::LineComment, &prefix[..1]);
        prefix.clone_into(&mut r.lit);
        r.comment_flags = if todo {
            CommentFlags::TODO
        } else {
            CommentFlags::NONE
        };
        r
    }

    /// Matches a delimited block comment from `open` to `close`.
    #[must_use]
    pub fn block_comment(open: &str, close: &str, flags: CommentFlags) -> Self {
        let mut r = Self::base(RuleKind::BlockComment, &open[..1]);
        open.clone_into(&mut r.lit);
        close.clone_into(&mut r.close);
        r.comment_flags = flags;
        r
    }

    /// Matches a quoted string delimited by `quote`.
    #[must_use]
    pub fn quoted_string(quote: u8, flags: QuoteFlags) -> Self {
        let q = String::from(quote as char);
        let mut r = Self::base(RuleKind::Quoted, q.clone());
        r.lit = q;
        r.quote_flags = flags;
        r
    }

    /// Matches a triple-delimited string (`"""..."""` or `'''...'''`).
    #[must_use]
    pub fn triple_quoted_string(quote: u8, flags: QuoteFlags) -> Self {
        let q = quote as char;
        let mut d = String::with_capacity(3);
        d.push(q);
        d.push(q);
        d.push(q);
        let mut r = Self::base(RuleKind::TripleQuoted, String::from(q));
        r.lit = d;
        r.quote_flags = flags;
        r
    }

    /// Matches a backslash escape sequence and emits `kind`.
    #[must_use]
    pub fn escape_rule(kind: TokenKind) -> Self {
        let mut r = Self::base(RuleKind::Escape, "\\");
        r.token_kind = kind;
        r
    }

    /// Matches a prefixed identifier starting with `prefix` followed by an
    /// identifier start byte.
    #[must_use]
    pub fn prefix_ident(prefix: u8, extra_cont: &str, kind: TokenKind) -> Self {
        let mut r = Self::base(RuleKind::PrefixIdent, String::from(prefix as char));
        extra_cont.clone_into(&mut r.close);
        r.token_kind = kind;
        r
    }

    /// Invokes `f` whenever the current byte is in `first_bytes`.
    #[must_use]
    pub fn custom(
        first_bytes: &str,
        f: impl Fn(&str, usize, bool, &mut Emitter<'_>) -> StepResult + Send + Sync + 'static,
    ) -> Self {
        let mut r = Self::base(RuleKind::Custom, first_bytes);
        r.fn_rule = Some(Arc::new(f));
        r
    }

    /// Invokes `f` whenever `line_start` is true and the current byte is in
    /// `first_bytes`.
    #[must_use]
    pub fn line_start(
        first_bytes: &str,
        f: impl Fn(&str, usize, bool, &mut Emitter<'_>) -> StepResult + Send + Sync + 'static,
    ) -> Self {
        let mut r = Self::base(RuleKind::LineStart, first_bytes);
        r.fn_rule = Some(Arc::new(f));
        r
    }

    /// Sets a custom state transition on match.
    #[must_use]
    pub const fn with_transition(mut self, action: Transition, target: StateId) -> Self {
        self.action = action;
        self.target = target;
        self
    }
}

/// Defines one state of a byte-dispatched state machine.
pub struct State {
    pub default_kind: TokenKind,
    pub flags: StateFlags,
    pub num_action: Transition,
    pub num_target: StateId,
    pub punct_action: Transition,
    pub punct_target: StateId,
    pub oper_action: Transition,
    pub oper_target: StateId,
    pub ident_action: Transition,
    pub ident_target: StateId,
    pub words: Option<Arc<WordTable>>,
    pub extra_ident_bytes: String,
    pub ident_hook: Option<IdentFn>,
    pub rules: Vec<StateRule>,
}

impl Default for State {
    fn default() -> Self {
        Self::new()
    }
}

impl State {
    /// Creates an empty state with default values.
    #[must_use]
    pub const fn new() -> Self {
        Self {
            default_kind: TokenKind::Plain,
            flags: StateFlags::NONE,
            num_action: Transition::Stay,
            num_target: 0,
            punct_action: Transition::Stay,
            punct_target: 0,
            oper_action: Transition::Stay,
            oper_target: 0,
            ident_action: Transition::Stay,
            ident_target: 0,
            words: None,
            extra_ident_bytes: String::new(),
            ident_hook: None,
            rules: Vec::new(),
        }
    }
}

const OP_SKIP: u8 = 0;
const OP_SPACE: u8 = 1;
const OP_IDENT: u8 = 2;
const OP_NUMBER: u8 = 3;
const OP_PUNCT: u8 = 4;
const OP_OPER: u8 = 5;
const OP_RULE_BASE: u8 = 16;
const STATE_STACK_CAP: usize = 32;

const INLINE_BUCKET_CAP: usize = 4;

struct RuleBucket {
    fallback_op: u8,
    len: u8,
    inline: [u16; INLINE_BUCKET_CAP],
    overflow: Vec<u16>,
}

impl RuleBucket {
    const fn new(fallback_op: u8) -> Self {
        Self {
            fallback_op,
            len: 0,
            inline: [0; INLINE_BUCKET_CAP],
            overflow: Vec::new(),
        }
    }

    fn push(&mut self, rule_idx: u16) {
        let idx = self.len as usize;
        if idx < INLINE_BUCKET_CAP {
            self.inline[idx] = rule_idx;
            self.len += 1;
        } else {
            self.overflow.push(rule_idx);
        }
    }
}

struct CompiledRule {
    rule: StateRule,
    extra_cont: Option<Box<[bool; 256]>>,
    first_lit_b: u8,
}

struct CompiledState {
    default_kind: TokenKind,
    pop_on_miss: bool,
    ident_cont: [bool; 256],
    words: Option<Arc<WordTable>>,
    ident_calls: bool,
    ident_action: Transition,
    ident_target: StateId,
    ident_hook: Option<IdentFn>,
    num_action: Transition,
    num_target: StateId,
    punct_action: Transition,
    punct_target: StateId,
    oper_action: Transition,
    oper_target: StateId,
    dispatch: [u8; 256],
    rules: Box<[CompiledRule]>,
    buckets: Box<[RuleBucket]>,
}

struct CompiledMachine {
    states: Box<[CompiledState]>,
}

/// Compiles a byte-dispatched state machine into an immutable, thread-safe
/// [`Grammar`].
#[must_use]
pub fn new_state_grammar(name: &str, mut states: Vec<State>, aliases: &[&str]) -> Grammar {
    if states.is_empty() {
        states.push(State::new());
    }
    let compiled = CompiledMachine {
        states: states.into_iter().map(compile_state).collect(),
    };
    Grammar::new(name, aliases, move |src, e| compiled.scan(src, e))
}

fn compile_state(s: State) -> CompiledState {
    let mut dispatch = [OP_SKIP; 256];
    let mut ident_cont = [false; 256];

    if s.flags.contains(StateFlags::IDENT_ENABLED) {
        for b in 0..256usize {
            let ch = b as u8;
            if is_ident_start(ch) {
                ident_cont[b] = true;
                dispatch[b] = OP_IDENT;
            } else if is_ident_cont(ch) {
                ident_cont[b] = true;
            }
        }
        for &ch in s.extra_ident_bytes.as_bytes() {
            ident_cont[ch as usize] = true;
            if ch == b'$' {
                dispatch[ch as usize] = OP_IDENT;
            }
        }
    }

    if s.flags.contains(StateFlags::NUMBERS) {
        for ch in b'0'..=b'9' {
            dispatch[ch as usize] = OP_NUMBER;
        }
    }

    if s.flags.contains(StateFlags::PUNCT) {
        for ch in *b"{}()[].,;:" {
            dispatch[ch as usize] = OP_PUNCT;
        }
    }

    if s.flags.contains(StateFlags::OPERATORS) {
        for ch in *b"+-*/%&|^~!=<>?" {
            dispatch[ch as usize] = OP_OPER;
        }
    }

    if s.flags.contains(StateFlags::WHITESPACE) {
        for ch in *b" \t\n\r" {
            dispatch[ch as usize] = OP_SPACE;
        }
    }

    let mut raw_rules = Vec::with_capacity(s.rules.len() + 1);
    if s.flags.contains(StateFlags::LEADING_DOT_NUM) {
        raw_rules.push(StateRule::base(RuleKind::LeadingDotNum, "."));
    }
    raw_rules.extend(s.rules);

    let mut compiled_rules = Vec::with_capacity(raw_rules.len());
    let mut buckets: Vec<RuleBucket> = Vec::new();

    for r in raw_rules {
        let extra_cont = (r.kind == RuleKind::PrefixIdent && !r.close.is_empty()).then(|| {
            let mut table = Box::new([false; 256]);
            for &b in r.close.as_bytes() {
                table[b as usize] = true;
            }
            table
        });
        let first_lit_b = r.lit.as_bytes().first().copied().unwrap_or(0);
        let first_bytes = r.first_bytes.clone();
        let rule_idx = compiled_rules.len();
        compiled_rules.push(CompiledRule {
            rule: r,
            extra_cont,
            first_lit_b,
        });

        for &b in first_bytes.as_bytes() {
            let mut code = dispatch[b as usize];
            if code < OP_RULE_BASE {
                let idx = buckets.len();
                if (OP_RULE_BASE as usize) + idx > 255 {
                    continue;
                }
                buckets.push(RuleBucket::new(code));
                code = OP_RULE_BASE + idx as u8;
                dispatch[b as usize] = code;
            }
            let b_idx = (code - OP_RULE_BASE) as usize;
            buckets[b_idx].push(rule_idx as u16);
        }
    }

    CompiledState {
        default_kind: s.default_kind,
        pop_on_miss: s.flags.contains(StateFlags::POP_ON_MISS),
        ident_cont,
        words: s.words,
        ident_calls: s.flags.contains(StateFlags::IDENT_CALLS),
        ident_action: s.ident_action,
        ident_target: s.ident_target,
        ident_hook: s.ident_hook,
        num_action: s.num_action,
        num_target: s.num_target,
        punct_action: s.punct_action,
        punct_target: s.punct_target,
        oper_action: s.oper_action,
        oper_target: s.oper_target,
        dispatch,
        rules: compiled_rules.into_boxed_slice(),
        buckets: buckets.into_boxed_slice(),
    }
}

impl CompiledMachine {
    fn scan(&self, src: &str, e: &mut Emitter<'_>) {
        let bytes = src.as_bytes();
        let n = bytes.len();
        if n == 0 || self.states.is_empty() {
            return;
        }

        let mut stack = [0 as StateId; STATE_STACK_CAP];
        let mut sp = 0usize;
        let mut cur_state_idx = 0usize;
        let mut st = &self.states[0];
        let mut i = 0usize;
        let mut line_start = true;
        let check_stop = e.can_stop_early();

        while i < n && (!check_stop || !e.stopped()) {
            let prev = i;
            let ch = bytes[i];
            let mut code = st.dispatch[ch as usize];

            if code >= OP_RULE_BASE {
                let bucket = &st.buckets[(code - OP_RULE_BASE) as usize];
                let mut matched_res = StepResult::MISS;
                for &r_idx in &bucket.inline[..bucket.len as usize] {
                    let res = exec_rule(&st.rules[r_idx as usize], src, i, line_start, e);
                    if res.ok {
                        matched_res = res;
                        break;
                    }
                }
                if !matched_res.ok && !bucket.overflow.is_empty() {
                    for &r_idx in &bucket.overflow {
                        let res = exec_rule(&st.rules[r_idx as usize], src, i, line_start, e);
                        if res.ok {
                            matched_res = res;
                            break;
                        }
                    }
                }
                if matched_res.ok {
                    let next = if matched_res.end <= i {
                        i + 1
                    } else {
                        matched_res.end
                    };
                    i = next;
                    line_start = bytes[i - 1] == b'\n';
                    let new_idx = self.apply_transition(
                        &mut stack,
                        &mut sp,
                        cur_state_idx,
                        matched_res.action,
                        matched_res.target,
                        matched_res.return_state,
                    );
                    if new_idx != cur_state_idx {
                        cur_state_idx = new_idx;
                        st = &self.states[cur_state_idx];
                    }
                    continue;
                }
                code = bucket.fallback_op;
            }

            match code {
                OP_SPACE => {
                    if bytes[i] == b'\n' {
                        line_start = true;
                    }
                    i += 1;
                    while i < n {
                        let b = bytes[i];
                        if b == b'\n' {
                            line_start = true;
                            i += 1;
                        } else if matches!(b, b' ' | b'\t' | b'\r') {
                            i += 1;
                        } else {
                            break;
                        }
                    }
                    continue;
                }
                OP_SKIP => {
                    if st.pop_on_miss && sp > 0 {
                        sp -= 1;
                        cur_state_idx = stack[sp] as usize;
                        st = &self.states[cur_state_idx];
                        continue;
                    }
                    let start = i;
                    loop {
                        line_start = bytes[i] == b'\n';
                        i += 1;
                        if i >= n || st.dispatch[bytes[i] as usize] != OP_SKIP {
                            break;
                        }
                    }
                    if st.default_kind != TokenKind::Plain {
                        e.emit(start, i, st.default_kind);
                    }
                    continue;
                }
                OP_IDENT => {
                    let start = i;
                    i += 1;
                    while i < n && st.ident_cont[bytes[i] as usize] {
                        i += 1;
                    }
                    if let Some(hook) = st.ident_hook.as_ref() {
                        let (new_end, act, tgt) = hook(src, start, i, st.words.as_deref(), e);
                        if new_end > i {
                            i = new_end;
                        }
                        line_start = false;
                        let new_idx =
                            self.apply_transition(&mut stack, &mut sp, cur_state_idx, act, tgt, 0);
                        if new_idx != cur_state_idx {
                            cur_state_idx = new_idx;
                            st = &self.states[cur_state_idx];
                        }
                        continue;
                    }
                    let w = &src[start..i];
                    let mut kind = match st.words.as_deref() {
                        Some(wt) => wt.lookup(w),
                        None => TokenKind::Plain,
                    };
                    if kind == TokenKind::Plain && st.ident_calls && has_call_paren(src, i) {
                        kind = TokenKind::Func;
                    }
                    if kind != TokenKind::Plain {
                        e.emit(start, i, kind);
                    }
                    line_start = false;
                    let new_idx = self.apply_transition(
                        &mut stack,
                        &mut sp,
                        cur_state_idx,
                        st.ident_action,
                        st.ident_target,
                        0,
                    );
                    if new_idx != cur_state_idx {
                        cur_state_idx = new_idx;
                        st = &self.states[cur_state_idx];
                    }
                }
                OP_NUMBER => {
                    let end = scan_number(src, i);
                    e.emit(i, end, TokenKind::Number);
                    i = end;
                    line_start = false;
                    let new_idx = self.apply_transition(
                        &mut stack,
                        &mut sp,
                        cur_state_idx,
                        st.num_action,
                        st.num_target,
                        0,
                    );
                    if new_idx != cur_state_idx {
                        cur_state_idx = new_idx;
                        st = &self.states[cur_state_idx];
                    }
                }
                OP_PUNCT => {
                    let start = i;
                    i += 1;
                    while i < n && st.dispatch[bytes[i] as usize] == OP_PUNCT {
                        i += 1;
                    }
                    e.emit(start, i, TokenKind::Punctuation);
                    line_start = false;
                    let new_idx = self.apply_transition(
                        &mut stack,
                        &mut sp,
                        cur_state_idx,
                        st.punct_action,
                        st.punct_target,
                        0,
                    );
                    if new_idx != cur_state_idx {
                        cur_state_idx = new_idx;
                        st = &self.states[cur_state_idx];
                    }
                }
                OP_OPER => {
                    let start = i;
                    i += 1;
                    while i < n && st.dispatch[bytes[i] as usize] == OP_OPER {
                        i += 1;
                    }
                    e.emit(start, i, TokenKind::Operator);
                    line_start = false;
                    let new_idx = self.apply_transition(
                        &mut stack,
                        &mut sp,
                        cur_state_idx,
                        st.oper_action,
                        st.oper_target,
                        0,
                    );
                    if new_idx != cur_state_idx {
                        cur_state_idx = new_idx;
                        st = &self.states[cur_state_idx];
                    }
                }
                _ => {}
            }

            if i <= prev {
                i = prev + 1;
            }
        }
    }

    #[inline]
    const fn apply_transition(
        &self,
        stack: &mut [StateId; STATE_STACK_CAP],
        sp: &mut usize,
        cur_idx: usize,
        action: Transition,
        target: StateId,
        ret_state: StateId,
    ) -> usize {
        match action {
            Transition::Stay => cur_idx,
            Transition::Push => {
                if (target as usize) < self.states.len() && *sp + 1 < STATE_STACK_CAP {
                    *sp += 1;
                    stack[*sp] = target;
                    target as usize
                } else {
                    cur_idx
                }
            }
            Transition::Pop => {
                if *sp > 0 {
                    *sp -= 1;
                    stack[*sp] as usize
                } else {
                    cur_idx
                }
            }
            Transition::Swap => {
                if (target as usize) < self.states.len() {
                    stack[*sp] = target;
                    target as usize
                } else {
                    cur_idx
                }
            }
            Transition::SwapPush => {
                if (ret_state as usize) < self.states.len() {
                    stack[*sp] = ret_state;
                }
                if (target as usize) < self.states.len() {
                    if *sp + 1 < STATE_STACK_CAP {
                        *sp += 1;
                        stack[*sp] = target;
                        target as usize
                    } else {
                        stack[*sp] as usize
                    }
                } else {
                    stack[*sp] as usize
                }
            }
        }
    }
}

#[inline]
fn exec_rule(
    cr: &CompiledRule,
    src: &str,
    pos: usize,
    line_start: bool,
    e: &mut Emitter<'_>,
) -> StepResult {
    let r = &cr.rule;
    let bytes = src.as_bytes();
    let rest = &bytes[pos..];

    match r.kind {
        RuleKind::Literal => {
            if r.lit.len() == 1 {
                e.emit(pos, pos + 1, r.token_kind);
                return StepResult {
                    end: pos + 1,
                    action: r.action,
                    target: r.target,
                    return_state: r.ret_state,
                    ok: true,
                };
            }
            if rest.starts_with(r.lit.as_bytes()) {
                e.emit(pos, pos + r.lit.len(), r.token_kind);
                return StepResult {
                    end: pos + r.lit.len(),
                    action: r.action,
                    target: r.target,
                    return_state: r.ret_state,
                    ok: true,
                };
            }
            StepResult::MISS
        }
        RuleKind::LineComment => {
            if !rest.starts_with(r.lit.as_bytes()) {
                return StepResult::MISS;
            }
            let start_body = pos + r.lit.len();
            let end = match find_byte(&bytes[start_body..], b'\n') {
                Some(nl) => start_body + nl,
                None => bytes.len(),
            };
            if r.comment_flags.contains(CommentFlags::TODO) {
                emit_comment_with_todo(src, pos, end, e);
            } else {
                e.emit(pos, end, TokenKind::Comment);
            }
            StepResult::matched(end)
        }
        RuleKind::BlockComment => {
            if !rest.starts_with(r.lit.as_bytes()) {
                return StepResult::MISS;
            }
            let mut cur = Cursor {
                src,
                pos: pos + r.lit.len(),
            };
            if r.comment_flags.contains(CommentFlags::NESTED) {
                cur.scan_nested_comment(&r.lit, &r.close);
            } else {
                cur.scan_until(&r.close);
            }
            if r.comment_flags.contains(CommentFlags::TODO) {
                emit_comment_with_todo(src, pos, cur.pos, e);
            } else {
                e.emit(pos, cur.pos, TokenKind::Comment);
            }
            StepResult::matched(cur.pos)
        }
        RuleKind::Quoted => {
            let end = scan_string_delim(src, pos, pos + 1, &r.lit, r.quote_flags, e);
            StepResult {
                end,
                action: r.action,
                target: r.target,
                return_state: r.ret_state,
                ok: true,
            }
        }
        RuleKind::TripleQuoted => {
            if rest.len() < 3 || rest[1] != cr.first_lit_b || rest[2] != cr.first_lit_b {
                return StepResult::MISS;
            }
            let end = scan_string_delim(
                src,
                pos,
                pos + 3,
                &r.lit,
                r.quote_flags.with(QuoteFlags::MULTILINE),
                e,
            );
            StepResult {
                end,
                action: r.action,
                target: r.target,
                return_state: r.ret_state,
                ok: true,
            }
        }
        RuleKind::Escape => {
            let esc_end = scan_escape(src, pos);
            e.emit(pos, esc_end, r.token_kind);
            StepResult::matched(esc_end)
        }
        RuleKind::PrefixIdent => {
            let n = bytes.len();
            if pos + 1 >= n || !is_ident_start(bytes[pos + 1]) {
                return StepResult::MISS;
            }
            let mut end = pos + 2;
            if let Some(extra) = cr.extra_cont.as_deref() {
                while end < n && (is_ident_cont(bytes[end]) || extra[bytes[end] as usize]) {
                    end += 1;
                }
            } else {
                while end < n && is_ident_cont(bytes[end]) {
                    end += 1;
                }
            }
            e.emit(pos, end, r.token_kind);
            StepResult {
                end,
                action: r.action,
                target: r.target,
                return_state: r.ret_state,
                ok: true,
            }
        }
        RuleKind::LeadingDotNum => {
            if pos + 1 >= bytes.len() || !is_digit(bytes[pos + 1]) {
                return StepResult::MISS;
            }
            let end = scan_number(src, pos);
            e.emit(pos, end, TokenKind::Number);
            StepResult::matched(end)
        }
        RuleKind::Custom => match r.fn_rule.as_ref() {
            Some(f) => {
                let res = f(src, pos, line_start, e);
                if !res.ok || res.end <= pos {
                    StepResult::MISS
                } else {
                    res
                }
            }
            None => StepResult::MISS,
        },
        RuleKind::LineStart => {
            if !line_start {
                return StepResult::MISS;
            }
            match r.fn_rule.as_ref() {
                Some(f) => {
                    let res = f(src, pos, line_start, e);
                    if !res.ok || res.end <= pos {
                        StepResult::MISS
                    } else {
                        res
                    }
                }
                None => StepResult::MISS,
            }
        }
    }
}

fn scan_string_delim(
    src: &str,
    start: usize,
    body_pos: usize,
    close_delim: &str,
    flags: QuoteFlags,
    e: &mut Emitter<'_>,
) -> usize {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let multiline = flags.contains(QuoteFlags::MULTILINE);
    let raw = flags.contains(QuoteFlags::RAW);
    let escapes = flags.contains(QuoteFlags::ESCAPES);

    if raw {
        let close_b = close_delim.as_bytes();
        if close_b.len() == 1 {
            if let Some(idx) = find_byte(&bytes[body_pos..], close_b[0]) {
                let mut end = body_pos + idx + 1;
                if !multiline && let Some(nl) = find_byte(&bytes[body_pos..body_pos + idx], b'\n') {
                    end = body_pos + nl;
                }
                e.emit(start, end, TokenKind::String);
                return end;
            }
        } else if let Some(idx) = find_bytes(&bytes[body_pos..], close_b) {
            let end = body_pos + idx + close_b.len();
            e.emit(start, end, TokenKind::String);
            return end;
        }
        let mut end = n;
        if !multiline && let Some(nl) = find_byte(&bytes[body_pos..], b'\n') {
            end = body_pos + nl;
        }
        e.emit(start, end, TokenKind::String);
        return end;
    }

    let close_b = close_delim.as_bytes();
    let mut i = body_pos;
    let mut seg_start = start;
    while i < n {
        let ch = bytes[i];
        if ch == b'\n' && !multiline {
            e.emit(seg_start, i, TokenKind::String);
            return i;
        }
        if close_b.len() == 1 {
            if ch == close_b[0] {
                i += 1;
                e.emit(seg_start, i, TokenKind::String);
                return i;
            }
        } else if bytes[i..].starts_with(close_b) {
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
