use std::collections::HashMap;
use std::sync::Arc;

use crate::{Token, TokenKind};

const MAX_EMBED_DEPTH: usize = 16;
const SINK_BUF_SIZE: usize = 256;

type ScanFn = Box<dyn Fn(&str, &mut Emitter<'_>) + Send + Sync>;

struct GrammarInner {
    name: String,
    aliases: Vec<String>,
    scan: ScanFn,
}

/// Language grammar pairing a canonical name, aliases, and scanner function.
#[derive(Clone)]
pub struct Grammar(Arc<GrammarInner>);

impl Grammar {
    /// Constructs an immutable grammar with a canonical name, aliases, and
    /// scanner function.
    pub fn new(
        name: &str,
        aliases: &[&str],
        scan: impl Fn(&str, &mut Emitter<'_>) + Send + Sync + 'static,
    ) -> Self {
        Self(Arc::new(GrammarInner {
            name: name.to_ascii_lowercase(),
            aliases: aliases.iter().map(|s| (*s).to_owned()).collect(),
            scan: Box::new(scan),
        }))
    }

    /// Returns the canonical lowercase name of the grammar.
    #[must_use]
    pub fn name(&self) -> &str {
        &self.0.name
    }

    /// Returns the registered aliases for the grammar.
    #[must_use]
    pub fn aliases(&self) -> &[String] {
        &self.0.aliases
    }

    pub(crate) fn scan_into(&self, src: &str, e: &mut Emitter<'_>) {
        (self.0.scan)(src, e);
    }
}

/// Immutable, thread-safe lookup table of [`Grammar`]s by canonical name and
/// alias.
#[derive(Clone, Default)]
pub struct Registry {
    by_name: HashMap<String, usize>,
    grammars: Vec<Grammar>,
}

impl Registry {
    /// Builds an immutable registry from `grammars`.
    /// Later grammars override earlier ones when names or aliases collide.
    #[must_use]
    pub fn new<I>(grammars: I) -> Self
    where
        I: IntoIterator<Item = Grammar>,
    {
        let mut list: Vec<Grammar> = Vec::new();
        let mut seen: HashMap<String, usize> = HashMap::new();
        let mut by_name: HashMap<String, usize> = HashMap::new();

        for g in grammars {
            if g.name().is_empty() {
                continue;
            }
            let canon = g.name();
            let idx = if let Some(&existing) = seen.get(canon) {
                list[existing] = g.clone();
                existing
            } else {
                let idx = list.len();
                seen.insert(canon.to_owned(), idx);
                list.push(g.clone());
                idx
            };
            by_name.insert(canon.to_owned(), idx);
            for alias in g.aliases() {
                if !alias.is_empty() {
                    by_name.insert(alias.to_ascii_lowercase(), idx);
                }
            }
        }

        Self {
            by_name,
            grammars: list,
        }
    }

    /// Returns a new registry containing all grammars from `self` plus `extra`
    /// (overriding on conflict).
    #[must_use]
    pub fn with<I>(&self, extra: I) -> Self
    where
        I: IntoIterator<Item = Grammar>,
    {
        Self::new(self.grammars.iter().cloned().chain(extra))
    }

    /// Looks up a grammar by canonical name or alias (ASCII case-insensitive,
    /// zero-alloc).
    #[must_use]
    pub fn lookup(&self, name: &str) -> Option<&Grammar> {
        if name.is_empty() {
            return None;
        }
        if let Some(&idx) = self.by_name.get(name) {
            return Some(&self.grammars[idx]);
        }
        let bytes = name.as_bytes();
        if bytes.len() <= 32 {
            let mut buf = [0u8; 32];
            let mut has_upper = false;
            for (i, &b) in bytes.iter().enumerate() {
                if b.is_ascii_uppercase() {
                    buf[i] = b + 32;
                    has_upper = true;
                } else {
                    buf[i] = b;
                }
            }
            if !has_upper {
                return None;
            }
            let lower = core::str::from_utf8(&buf[..bytes.len()]).unwrap();
            return self.by_name.get(lower).map(|&idx| &self.grammars[idx]);
        }
        let lower = name.to_ascii_lowercase();
        self.by_name.get(&lower).map(|&idx| &self.grammars[idx])
    }

    /// Returns sorted canonical grammar names in the registry.
    #[must_use]
    pub fn names(&self) -> Vec<&str> {
        let mut out: Vec<&str> = self.grammars.iter().map(Grammar::name).collect();
        out.sort_unstable();
        out
    }

    /// Streams tokens for the named language in `self`, falling back to `Plain`
    /// if unknown.
    pub fn each_token(&self, src: &str, lang: &str, f: impl FnMut(Token)) {
        each_token(src, self.lookup(lang), Some(self), f);
    }

    /// Streams tokens while `f` returns `true` for the named language in
    /// `self`.
    pub fn each_token_while(&self, src: &str, lang: &str, f: impl FnMut(Token) -> bool) {
        each_token_while(src, self.lookup(lang), Some(self), f);
    }

    /// Appends tokens for the named language in `self` onto `dst`.
    pub fn tokenize_into(&self, dst: &mut Vec<Token>, src: &str, lang: &str) {
        tokenize_into(dst, src, self.lookup(lang), Some(self));
    }

    /// Tokenizes `src` for the named language in `self`.
    #[must_use]
    pub fn tokenize(&self, src: &str, lang: &str) -> Vec<Token> {
        tokenize(src, self.lookup(lang), Some(self))
    }

    /// Incrementally scans `tail` (which starts at `base_offset` in the full
    /// document) resuming from `checkpoint`, emitting tokens with absolute
    /// byte offsets and invoking `on_checkpoint` at each safe line start.
    /// Returning `false` from `on_checkpoint` stops scanning immediately.
    pub fn scan_from(
        &self,
        tail: &str,
        base_offset: usize,
        checkpoint: &Checkpoint,
        lang: &str,
        on_token: impl FnMut(Token),
        on_checkpoint: impl FnMut(usize, &Checkpoint) -> bool,
    ) {
        scan_from(
            tail,
            base_offset,
            checkpoint,
            self.lookup(lang),
            Some(self),
            on_token,
            on_checkpoint,
        );
    }
}

const INITIAL_MODE: u8 = 0xff;
const CUSTOM_MODE: u8 = 0xfe;

const INLINE_STACK_CAP: usize = 6;
const INLINE_LEN_SPILL: u8 = 0xff;

#[cfg(feature = "__lang")]
#[derive(Clone, PartialEq, Eq, Debug)]
pub(crate) enum CloseCond {
    Until {
        str_idx: u8,
        flags: u8,
        after_mask_idx: u8,
    },
    LineDelim {
        delim: Box<[u8]>,
        flags: u8,
        max_lead: u8,
        close_kind: TokenKind,
    },
}

#[cfg(feature = "__lang")]
#[derive(Clone, PartialEq, Eq, Debug)]
pub(crate) enum EmbedTarget {
    Direct { embed_idx: u8, fallback: TokenKind },
    Lookup { lang: Box<str>, fallback: TokenKind },
    SelfMode { start_mode: u8, fallback: TokenKind },
}

#[cfg(feature = "__lang")]
#[derive(Clone, PartialEq, Eq, Debug)]
pub(crate) struct EmbedFrame {
    pub(crate) outer_mode: u8,
    pub(crate) outer_stack: Box<[u8]>,
    pub(crate) close: CloseCond,
    pub(crate) target: EmbedTarget,
}

#[derive(Clone, PartialEq, Eq, Debug)]
struct CheckpointExtra {
    stack: Box<[u8]>,
    #[cfg(feature = "__lang")]
    embeds: Box<[EmbedFrame]>,
}

/// Opaque scanner state captured at a safe line start (`offset == 0` or
/// immediately after `'\n'`).
///
/// Cheap to clone (16 bytes inline, zero heap allocations for top-level states
/// with mode stack depth <= 6) and comparable with `==` to detect convergence
/// during incremental re-highlighting.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Checkpoint {
    mode: u8,
    inline_len: u8,
    inline_stack: [u8; INLINE_STACK_CAP],
    extra: Option<Box<CheckpointExtra>>,
}

impl Default for Checkpoint {
    fn default() -> Self {
        Self::initial()
    }
}

impl Checkpoint {
    /// Initial scanner state at the start of a document (`offset == 0`).
    #[must_use]
    pub const fn initial() -> Self {
        Self {
            mode: INITIAL_MODE,
            inline_len: 0,
            inline_stack: [0; INLINE_STACK_CAP],
            extra: None,
        }
    }

    /// Returns `true` if this checkpoint represents the initial
    /// start-of-document state.
    #[must_use]
    pub const fn is_initial(&self) -> bool {
        self.mode == INITIAL_MODE && self.extra.is_none()
    }

    fn pack(mode: u8, stack: &[u8], #[cfg(feature = "__lang")] embeds: &[EmbedFrame]) -> Self {
        let mut inline_stack = [0u8; INLINE_STACK_CAP];
        let (inline_len, extra_stack) = if stack.len() <= INLINE_STACK_CAP {
            inline_stack[..stack.len()].copy_from_slice(stack);
            (stack.len() as u8, Box::<[u8]>::default())
        } else {
            (INLINE_LEN_SPILL, stack.to_vec().into_boxed_slice())
        };
        #[cfg(feature = "__lang")]
        let need_extra = !embeds.is_empty() || inline_len == INLINE_LEN_SPILL;
        #[cfg(not(feature = "__lang"))]
        let need_extra = inline_len == INLINE_LEN_SPILL;
        let extra = need_extra.then(|| {
            Box::new(CheckpointExtra {
                stack: extra_stack,
                #[cfg(feature = "__lang")]
                embeds: embeds.to_vec().into_boxed_slice(),
            })
        });
        Self {
            mode,
            inline_len,
            inline_stack,
            extra,
        }
    }

    pub(crate) fn from_custom(state: &[u8]) -> Self {
        if state.is_empty() {
            return Self::initial();
        }
        Self::pack(
            CUSTOM_MODE,
            state,
            #[cfg(feature = "__lang")]
            &[],
        )
    }

    pub(crate) fn custom_state(&self) -> &[u8] {
        if self.mode != CUSTOM_MODE {
            return &[];
        }
        if self.inline_len == INLINE_LEN_SPILL {
            self.extra
                .as_deref()
                .map(|ex| ex.stack.as_ref())
                .unwrap_or(&[])
        } else {
            &self.inline_stack[..self.inline_len as usize]
        }
    }

    #[cfg(feature = "__lang")]
    pub(crate) fn from_vm(start_mode: u8, mode: u8, stack: &[u8], embeds: &[EmbedFrame]) -> Self {
        if embeds.is_empty() && stack.is_empty() && mode == start_mode {
            return Self::initial();
        }
        Self::pack(mode, stack, embeds)
    }

    #[cfg(feature = "__lang")]
    pub(crate) fn leaf_state(&self, start_mode: u8) -> (u8, &[u8]) {
        if self.mode == INITIAL_MODE || self.mode == CUSTOM_MODE {
            return (start_mode, &[]);
        }
        let stack = if self.inline_len == INLINE_LEN_SPILL {
            &self.extra.as_deref().unwrap().stack
        } else {
            &self.inline_stack[..self.inline_len as usize]
        };
        (self.mode, stack)
    }

    #[cfg(feature = "__lang")]
    pub(crate) fn embeds(&self) -> &[EmbedFrame] {
        self.extra
            .as_deref()
            .map(|ex| ex.embeds.as_ref())
            .unwrap_or(&[])
    }
}

trait SinkOps {
    fn flush(&mut self, tokens: &[Token]) -> bool;
    fn checkpoint(&mut self, _offset: usize, _cp: &Checkpoint) -> bool {
        true
    }
}

struct VecHost<'v> {
    dst: &'v mut Vec<Token>,
}

impl SinkOps for VecHost<'_> {
    fn flush(&mut self, tokens: &[Token]) -> bool {
        self.dst.extend_from_slice(tokens);
        false
    }
}

struct EachHost<F> {
    f: F,
}

impl<F: FnMut(Token)> SinkOps for EachHost<F> {
    fn flush(&mut self, tokens: &[Token]) -> bool {
        for &tok in tokens {
            (self.f)(tok);
        }
        false
    }
}

struct WhileHost<F> {
    f: F,
}

impl<F: FnMut(Token) -> bool> SinkOps for WhileHost<F> {
    fn flush(&mut self, tokens: &[Token]) -> bool {
        for &tok in tokens {
            if !(self.f)(tok) {
                return true;
            }
        }
        false
    }
}

struct ScanFromHost<FT, FC> {
    on_token: FT,
    on_checkpoint: FC,
}

impl<FT: FnMut(Token), FC: FnMut(usize, &Checkpoint) -> bool> SinkOps for ScanFromHost<FT, FC> {
    fn flush(&mut self, tokens: &[Token]) -> bool {
        for &tok in tokens {
            (self.on_token)(tok);
        }
        false
    }

    fn checkpoint(&mut self, offset: usize, cp: &Checkpoint) -> bool {
        (self.on_checkpoint)(offset, cp)
    }
}

struct CheckpointCore {
    resume: Option<Checkpoint>,
    #[cfg(feature = "__lang")]
    resume_frame_idx: usize,
    #[cfg(feature = "__lang")]
    active_embeds: Vec<EmbedFrame>,
    suppress_depth: usize,
    #[cfg(feature = "__lang")]
    last_cp_abs: u32,
}

struct SinkCore {
    src_len: u32,
    last_end: u32,
    depth: usize,
    default_kind: TokenKind,
    buf: [Token; SINK_BUF_SIZE],
    n: usize,
    stop: bool,
    cp: Option<Box<CheckpointCore>>,
}

impl SinkCore {
    const fn new(base: u32, end: u32, cp: Option<Box<CheckpointCore>>) -> Self {
        Self {
            src_len: end,
            last_end: base,
            depth: 0,
            default_kind: TokenKind::Plain,
            buf: [Token::new(0, 0, TokenKind::Plain); SINK_BUF_SIZE],
            n: 0,
            stop: false,
            cp,
        }
    }

    #[inline(always)]
    fn push_span(&mut self, ops: &mut dyn SinkOps, abs_start: u32, abs_end: u32, kind: TokenKind) {
        let mut n = self.n;
        if n >= SINK_BUF_SIZE - 1 {
            if self.flush_keep_last(ops) {
                return;
            }
            n = 1;
        }
        if abs_start > self.last_end {
            let def = self.default_kind;
            if kind == def {
                if n > 0 && self.buf[n - 1].kind == def {
                    self.buf[n - 1].end = abs_end;
                } else {
                    self.buf[n] = Token::new(self.last_end, abs_end, def);
                    n += 1;
                }
            } else {
                if n > 0 && self.buf[n - 1].kind == def {
                    self.buf[n - 1].end = abs_start;
                } else {
                    self.buf[n] = Token::new(self.last_end, abs_start, def);
                    n += 1;
                }
                self.buf[n] = Token::new(abs_start, abs_end, kind);
                n += 1;
            }
        } else if n > 0 && self.buf[n - 1].kind == kind {
            self.buf[n - 1].end = abs_end;
        } else {
            self.buf[n] = Token::new(abs_start, abs_end, kind);
            n += 1;
        }
        self.n = n;
        self.last_end = abs_end;
    }

    #[inline]
    fn emit_bound(
        &mut self,
        ops: &mut dyn SinkOps,
        base: u32,
        limit: u32,
        start: usize,
        end: usize,
        kind: TokenKind,
    ) {
        if self.stop {
            return;
        }
        let abs_start = (base + start as u32).max(self.last_end);
        let abs_end = (base + end as u32).min(limit);
        if abs_start >= abs_end {
            return;
        }
        self.push_span(ops, abs_start, abs_end, kind);
    }

    fn fill_gap(&mut self, ops: &mut dyn SinkOps, up_to: u32) {
        let up_to = up_to.min(self.src_len);
        if self.stop || up_to <= self.last_end {
            return;
        }
        self.push_token(ops, Token::new(self.last_end, up_to, self.default_kind));
        self.last_end = up_to;
    }

    #[inline(always)]
    fn push_token(&mut self, ops: &mut dyn SinkOps, tok: Token) {
        if self.n > 0
            && self.buf[self.n - 1].kind == tok.kind
            && self.buf[self.n - 1].end == tok.start
        {
            self.buf[self.n - 1].end = tok.end;
            return;
        }
        if self.n >= SINK_BUF_SIZE && self.flush_keep_last(ops) {
            return;
        }
        self.buf[self.n] = tok;
        self.n += 1;
    }

    #[cold]
    #[inline(never)]
    fn flush_keep_last(&mut self, ops: &mut dyn SinkOps) -> bool {
        if self.n <= 1 {
            return self.stop;
        }
        let last = self.buf[self.n - 1];
        if ops.flush(&self.buf[..self.n - 1]) {
            self.stop = true;
            self.n = 0;
            return true;
        }
        self.buf[0] = last;
        self.n = 1;
        false
    }

    fn flush_all(&mut self, ops: &mut dyn SinkOps) {
        if !self.stop && self.n > 0 && ops.flush(&self.buf[..self.n]) {
            self.stop = true;
        }
        self.n = 0;
    }

    fn finish(&mut self, ops: &mut dyn SinkOps) {
        if !self.stop && self.last_end < self.src_len {
            self.push_token(
                ops,
                Token::new(self.last_end, self.src_len, self.default_kind),
            );
            self.last_end = self.src_len;
        }
        self.flush_all(ops);
    }
}

/// Receives non-overlapping tokens from a grammar scanner and forwards them to
/// the engine.
pub struct Emitter<'a> {
    core: &'a mut SinkCore,
    ops: &'a mut dyn SinkOps,
    reg: Option<&'a Registry>,
    base: u32,
    limit: u32,
    resumed: bool,
    #[cfg(feature = "__lang")]
    embed_line_start: bool,
}

impl<'a> Emitter<'a> {
    /// Returns `true` if the consumer requested early termination (from
    /// [`each_token_while`] or [`scan_from`]).
    #[must_use]
    pub const fn stopped(&self) -> bool {
        self.core.stop
    }

    /// Returns `true` when this scanner slice was resumed mid-document
    /// (`base_offset > 0` in [`scan_from`] or a resumed embedded scan).
    #[must_use]
    pub const fn is_resumed(&self) -> bool {
        self.resumed
    }

    /// Returns `true` when the active top-level scan is collecting line-start
    /// checkpoints (i.e. inside [`scan_from`] at embed depth 0). Custom
    /// scanners can check this to skip serializing checkpoint state during
    /// ordinary [`tokenize`] / [`each_token`] calls or embedded scans.
    #[must_use]
    pub fn wants_checkpoints(&self) -> bool {
        self.core.depth == 0
            && self
                .core
                .cp
                .as_deref()
                .is_some_and(|c| c.suppress_depth == 0)
    }

    /// Returns the custom scanner state bytes carried by the [`Checkpoint`]
    /// passed to [`scan_from`], or `&[]` when starting from the initial state
    /// or during a non-resumed / embedded scan.
    #[must_use]
    pub fn resume_state(&self) -> &[u8] {
        if self.core.depth > 0 {
            return &[];
        }
        self.core
            .cp
            .as_deref()
            .and_then(|c| c.resume.as_ref())
            .map(Checkpoint::custom_state)
            .unwrap_or(&[])
    }

    /// Reports a resumable custom scanner state at byte `offset` relative to
    /// the current scanner slice (typically immediately after `'\n'`).
    ///
    /// Must be called before emitting any tokens at or past `offset` (calls
    /// with `offset` behind already-emitted tokens are ignored). Flushes all
    /// pending tokens before `offset`, delivers a [`Checkpoint`] carrying
    /// `state` (with `&[]` normalized to [`Checkpoint::initial`]) to the
    /// [`scan_from`] callback, and returns `false` if the caller requested
    /// early termination.
    pub fn checkpoint(&mut self, offset: usize, state: &[u8]) -> bool {
        if self.core.stop {
            return false;
        }
        if !self.wants_checkpoints() {
            return true;
        }
        let max_rel = (self.limit - self.base) as usize;
        let rel = offset.min(max_rel);
        let abs_pos = self.base + rel as u32;
        if abs_pos < self.core.last_end {
            return true;
        }
        self.core.fill_gap(self.ops, abs_pos);
        self.core.flush_all(self.ops);
        if self.core.stop {
            return false;
        }
        let cp = Checkpoint::from_custom(state);
        if !self.ops.checkpoint(abs_pos as usize, &cp) {
            self.core.stop = true;
            return false;
        }
        true
    }

    #[cfg(feature = "__lang")]
    #[inline]
    pub(crate) fn checkpoints_active(&self) -> bool {
        self.core
            .cp
            .as_deref()
            .is_some_and(|c| c.suppress_depth == 0)
    }

    #[cfg(feature = "__lang")]
    pub(crate) fn take_resume(&mut self) -> Option<(Checkpoint, usize)> {
        let cp = self.core.cp.as_deref_mut()?;
        if cp.suppress_depth > 0 {
            return None;
        }
        let state = cp.resume.take()?;
        let idx = cp.resume_frame_idx;
        Some((state, idx))
    }

    #[cfg(feature = "__lang")]
    pub(crate) fn set_resume(&mut self, state: Checkpoint, frame_idx: usize) {
        if let Some(cp) = self.core.cp.as_deref_mut() {
            cp.resume = Some(state);
            cp.resume_frame_idx = frame_idx;
        }
    }

    #[cfg(feature = "__lang")]
    #[inline]
    pub(crate) const fn embed_at_line_start(&self) -> bool {
        self.embed_line_start
    }

    #[cfg(feature = "__lang")]
    pub(crate) fn emit_checkpoint(
        &mut self,
        rel_pos: usize,
        start_mode: u8,
        mode: u8,
        stack: &[u8],
    ) -> bool {
        let abs_pos = self.base + rel_pos as u32;
        if self
            .core
            .cp
            .as_deref()
            .is_some_and(|c| c.last_cp_abs == abs_pos)
        {
            return true;
        }
        self.core.fill_gap(self.ops, abs_pos);
        self.core.flush_all(self.ops);
        if self.core.stop {
            return false;
        }
        let cp = {
            let Some(cp_core) = self.core.cp.as_deref_mut() else {
                return true;
            };
            if cp_core.suppress_depth > 0 {
                return true;
            }
            cp_core.last_cp_abs = abs_pos;
            Checkpoint::from_vm(start_mode, mode, stack, &cp_core.active_embeds)
        };
        if !self.ops.checkpoint(abs_pos as usize, &cp) {
            self.core.stop = true;
            return false;
        }
        true
    }

    /// Emits a token for byte range `[start, end)` relative to the current
    /// scanner slice.
    #[inline]
    pub fn emit(&mut self, start: usize, end: usize, kind: TokenKind) {
        if start < end {
            self.core
                .emit_bound(self.ops, self.base, self.limit, start, end, kind);
        }
    }

    /// Internal fast-path emit for VM scanners whose emitted spans are
    /// monotonically non-overlapping and within `[0, limit - base]`.
    #[cfg(feature = "__lang")]
    #[inline(always)]
    pub(crate) fn emit_vm(&mut self, start: usize, end: usize, kind: TokenKind) {
        let abs_start = self.base + start as u32;
        let abs_end = self.base + end as u32;
        debug_assert!(abs_start < abs_end);
        debug_assert!(abs_start >= self.core.last_end);
        debug_assert!(abs_end <= self.limit);
        if !self.core.stop {
            self.core.push_span(self.ops, abs_start, abs_end, kind);
        }
    }

    /// Looks up a language grammar in the active [`Registry`] by canonical
    /// name or alias.
    #[must_use]
    pub fn lookup(&self, name: &str) -> Option<&'a Grammar> {
        self.reg.and_then(|r| r.lookup(name))
    }

    /// Delegates `src[start..end]` to `grammar`, emitting `fallback_kind` for
    /// unmatched gaps, missing grammars, or nesting beyond the depth limit.
    pub fn embed(
        &mut self,
        src: &str,
        start: usize,
        end: usize,
        grammar: Option<&Grammar>,
        fallback_kind: TokenKind,
    ) {
        self.embed_opt(
            src,
            start,
            end,
            fallback_kind,
            false,
            #[cfg(feature = "__lang")]
            None,
            grammar.map(|g| move |sub: &str, child: &mut Emitter<'_>| g.scan_into(sub, child)),
        );
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn embed_opt<F: FnOnce(&str, &mut Emitter<'_>)>(
        &mut self,
        src: &str,
        start: usize,
        end: usize,
        fallback_kind: TokenKind,
        resumed: bool,
        #[cfg(feature = "__lang")] frame: Option<EmbedFrame>,
        scan: Option<F>,
    ) {
        let end = end.min(src.len());
        if self.core.stop || start >= end {
            return;
        }
        let abs_start = (self.base + start as u32).max(self.core.last_end);
        let abs_end = (self.base + end as u32).min(self.limit);
        if abs_start >= abs_end {
            return;
        }

        self.core.fill_gap(self.ops, abs_start);
        if let Some(f) = scan
            && self.core.depth < MAX_EMBED_DEPTH
        {
            let prev_kind = self.core.default_kind;
            self.core.default_kind = fallback_kind;
            self.core.depth += 1;
            #[cfg(feature = "__lang")]
            let pushed = if let Some(fr) = frame {
                if let Some(cp) = self.core.cp.as_deref_mut() {
                    cp.active_embeds.push(fr);
                    true
                } else {
                    false
                }
            } else {
                if let Some(cp) = self.core.cp.as_deref_mut() {
                    cp.suppress_depth += 1;
                }
                false
            };
            #[cfg(not(feature = "__lang"))]
            if let Some(cp) = self.core.cp.as_deref_mut() {
                cp.suppress_depth += 1;
            }
            #[cfg(feature = "__lang")]
            let embed_line_start = !resumed && start > 0 && src.as_bytes()[start - 1] == b'\n';
            {
                let mut child = Emitter {
                    core: self.core,
                    ops: self.ops,
                    reg: self.reg,
                    base: abs_start,
                    limit: abs_end,
                    resumed,
                    #[cfg(feature = "__lang")]
                    embed_line_start,
                };
                f(&src[start..end], &mut child);
            }
            #[cfg(feature = "__lang")]
            if let Some(cp) = self.core.cp.as_deref_mut() {
                if pushed {
                    cp.active_embeds.pop();
                } else {
                    cp.suppress_depth -= 1;
                }
            }
            #[cfg(not(feature = "__lang"))]
            if let Some(cp) = self.core.cp.as_deref_mut() {
                cp.suppress_depth -= 1;
            }
            self.core.depth -= 1;
            self.core.fill_gap(self.ops, abs_end);
            self.core.default_kind = prev_kind;
        } else {
            self.core
                .push_token(self.ops, Token::new(abs_start, abs_end, fallback_kind));
            self.core.last_end = abs_end;
        }
    }
}

fn run_scan_at<O: SinkOps>(
    src: &str,
    base_offset: usize,
    cp: Option<Box<CheckpointCore>>,
    grammar: Option<&Grammar>,
    reg: Option<&Registry>,
    mut host: O,
) {
    let Some(end) = base_offset.checked_add(src.len()) else {
        return;
    };
    if src.is_empty() || end > u32::MAX as usize {
        return;
    }
    let (base, limit) = (base_offset as u32, end as u32);
    let mut core = SinkCore::new(base, limit, cp);
    {
        let mut root = Emitter {
            core: &mut core,
            ops: &mut host,
            reg,
            base,
            limit,
            resumed: base_offset > 0,
            #[cfg(feature = "__lang")]
            embed_line_start: false,
        };
        if let Some(g) = grammar {
            g.scan_into(src, &mut root);
        }
    }
    core.finish(&mut host);
}

fn run_scan<O: SinkOps>(src: &str, grammar: Option<&Grammar>, reg: Option<&Registry>, host: O) {
    run_scan_at(src, 0, None, grammar, reg, host);
}

/// Streams tokens for `src` using `grammar` (and `reg` for embedded
/// sub-languages). Plain text is produced for any unmatched gaps, guaranteeing
/// full contiguous coverage.
pub fn each_token(
    src: &str,
    grammar: Option<&Grammar>,
    reg: Option<&Registry>,
    f: impl FnMut(Token),
) {
    run_scan(src, grammar, reg, EachHost { f });
}

/// Streams tokens while `f` returns `true`, allowing early termination.
pub fn each_token_while(
    src: &str,
    grammar: Option<&Grammar>,
    reg: Option<&Registry>,
    f: impl FnMut(Token) -> bool,
) {
    run_scan(src, grammar, reg, WhileHost { f });
}

/// Appends tokens for `src` onto `dst`. Reusing `dst` across calls avoids
/// allocations.
pub fn tokenize_into(
    dst: &mut Vec<Token>,
    src: &str,
    grammar: Option<&Grammar>,
    reg: Option<&Registry>,
) {
    run_scan(src, grammar, reg, VecHost { dst });
}

/// Tokenizes `src` into a newly allocated `Vec<Token>`.
#[must_use]
pub fn tokenize(src: &str, grammar: Option<&Grammar>, reg: Option<&Registry>) -> Vec<Token> {
    if src.is_empty() {
        return Vec::new();
    }
    let est = (src.len() / 6 + 4).min(4096);
    let mut dst = Vec::with_capacity(est);
    tokenize_into(&mut dst, src, grammar, reg);
    dst
}

/// Incrementally scans `tail` (starting at byte offset `base_offset` in the
/// document) resuming from `checkpoint`.
///
/// Emits tokens with absolute byte offsets (`start >= base_offset`). Invokes
/// `on_checkpoint(offset, cp)` at each safe line start after a newline with
/// its absolute byte offset; returning `false` stops scanning immediately with
/// all tokens before `offset` already delivered.
pub fn scan_from(
    tail: &str,
    base_offset: usize,
    checkpoint: &Checkpoint,
    grammar: Option<&Grammar>,
    reg: Option<&Registry>,
    on_token: impl FnMut(Token),
    on_checkpoint: impl FnMut(usize, &Checkpoint) -> bool,
) {
    let cp_core = Box::new(CheckpointCore {
        resume: (!checkpoint.is_initial()).then(|| checkpoint.clone()),
        #[cfg(feature = "__lang")]
        resume_frame_idx: 0,
        #[cfg(feature = "__lang")]
        active_embeds: Vec::new(),
        suppress_depth: 0,
        #[cfg(feature = "__lang")]
        last_cp_abs: u32::MAX,
    });
    let host = ScanFromHost {
        on_token,
        on_checkpoint,
    };
    run_scan_at(tail, base_offset, Some(cp_core), grammar, reg, host);
}
