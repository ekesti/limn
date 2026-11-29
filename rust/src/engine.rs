use std::collections::HashMap;
use std::sync::Arc;

use crate::{Token, TokenKind};

const MAX_EMBED_DEPTH: usize = 16;
const SINK_BUF_SIZE: usize = 128;

type ScanFn = Arc<dyn Fn(&str, &mut Emitter<'_>) + Send + Sync>;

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
            scan: Arc::new(scan),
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
            let canon = g.name().to_ascii_lowercase();
            let idx = if let Some(&existing) = seen.get(&canon) {
                list[existing] = g.clone();
                existing
            } else {
                let idx = list.len();
                seen.insert(canon.clone(), idx);
                list.push(g.clone());
                idx
            };
            by_name.insert(canon, idx);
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
            let lower = core::str::from_utf8(&buf[..bytes.len()]).ok()?;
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
}

trait SinkOps {
    fn can_stop_early(&self) -> bool;
    fn flush(&mut self, tokens: &[Token]) -> bool;
    fn lookup_grammar(&self, name: &str) -> Option<Grammar>;
}

fn lookup_in_registry(reg: Option<&Registry>, name: &str) -> Option<Grammar> {
    if name.is_empty() {
        return None;
    }
    reg.and_then(|r| r.lookup(name).cloned())
}

struct VecHost<'r, 'v> {
    reg: Option<&'r Registry>,
    dst: &'v mut Vec<Token>,
}

impl SinkOps for VecHost<'_, '_> {
    fn can_stop_early(&self) -> bool {
        false
    }

    fn flush(&mut self, tokens: &[Token]) -> bool {
        self.dst.extend_from_slice(tokens);
        false
    }

    fn lookup_grammar(&self, name: &str) -> Option<Grammar> {
        lookup_in_registry(self.reg, name)
    }
}

struct EachHost<'r, F> {
    reg: Option<&'r Registry>,
    f: F,
}

impl<F: FnMut(Token)> SinkOps for EachHost<'_, F> {
    fn can_stop_early(&self) -> bool {
        false
    }

    fn flush(&mut self, tokens: &[Token]) -> bool {
        for &tok in tokens {
            (self.f)(tok);
        }
        false
    }

    fn lookup_grammar(&self, name: &str) -> Option<Grammar> {
        lookup_in_registry(self.reg, name)
    }
}

struct WhileHost<'r, F> {
    reg: Option<&'r Registry>,
    f: F,
}

impl<F: FnMut(Token) -> bool> SinkOps for WhileHost<'_, F> {
    fn can_stop_early(&self) -> bool {
        true
    }

    fn flush(&mut self, tokens: &[Token]) -> bool {
        for &tok in tokens {
            if !(self.f)(tok) {
                return true;
            }
        }
        false
    }

    fn lookup_grammar(&self, name: &str) -> Option<Grammar> {
        lookup_in_registry(self.reg, name)
    }
}

struct SinkCore {
    src_len: u32,
    last_end: u32,
    depth: usize,
    default_kind: TokenKind,
    has_pending: bool,
    pending: Token,
    buf: [Token; SINK_BUF_SIZE],
    n: usize,
    stop: bool,
    can_stop_early: bool,
}

impl SinkCore {
    const fn new(src_len: u32, can_stop_early: bool) -> Self {
        Self {
            src_len,
            last_end: 0,
            depth: 0,
            default_kind: TokenKind::Plain,
            has_pending: false,
            pending: Token::new(0, 0, TokenKind::Plain),
            buf: [Token::new(0, 0, TokenKind::Plain); SINK_BUF_SIZE],
            n: 0,
            stop: false,
            can_stop_early,
        }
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
        if self.stop || start >= end {
            return;
        }
        let abs_start = (base + start as u32).max(self.last_end);
        let abs_end = (base + end as u32).min(limit);
        if abs_start >= abs_end {
            return;
        }

        if abs_start > self.last_end {
            let gap_start = self.last_end;
            let gap_kind = self.default_kind;
            if self.has_pending {
                if self.pending.kind == gap_kind && self.pending.end == gap_start {
                    self.pending.end = abs_start;
                } else {
                    self.buf[self.n] = self.pending;
                    self.n += 1;
                    if self.n == SINK_BUF_SIZE {
                        self.flush_buf(ops);
                        if self.stop {
                            return;
                        }
                    }
                    self.pending = Token::new(gap_start, abs_start, gap_kind);
                }
            } else {
                self.pending = Token::new(gap_start, abs_start, gap_kind);
                self.has_pending = true;
            }
        }

        if self.has_pending {
            if self.pending.kind == kind && self.pending.end == abs_start {
                self.pending.end = abs_end;
                self.last_end = abs_end;
                return;
            }
            self.buf[self.n] = self.pending;
            self.n += 1;
            if self.n == SINK_BUF_SIZE {
                self.flush_buf(ops);
                if self.stop {
                    return;
                }
            }
        }
        self.pending = Token::new(abs_start, abs_end, kind);
        self.has_pending = true;
        self.last_end = abs_end;
    }

    fn emit_raw(&mut self, ops: &mut dyn SinkOps, start: u32, end: u32, kind: TokenKind) {
        if start < end {
            self.push_token(ops, Token::new(start, end, kind));
        }
    }

    fn fill_gap(&mut self, ops: &mut dyn SinkOps, mut up_to: u32) {
        if self.stop || up_to <= self.last_end {
            return;
        }
        if up_to > self.src_len {
            up_to = self.src_len;
        }
        if up_to > self.last_end {
            self.push_token(ops, Token::new(self.last_end, up_to, self.default_kind));
            self.last_end = up_to;
        }
    }

    fn push_token(&mut self, ops: &mut dyn SinkOps, tok: Token) {
        if self.has_pending {
            if self.pending.kind == tok.kind && self.pending.end == tok.start {
                self.pending.end = tok.end;
                return;
            }
            self.buf[self.n] = self.pending;
            self.n += 1;
            if self.n == SINK_BUF_SIZE {
                self.flush_buf(ops);
            }
        }
        self.pending = tok;
        self.has_pending = true;
    }

    #[cold]
    #[inline(never)]
    fn flush_buf(&mut self, ops: &mut dyn SinkOps) {
        if self.n == 0 || self.stop {
            self.n = 0;
            return;
        }
        if ops.flush(&self.buf[..self.n]) {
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
        if !self.stop && self.has_pending {
            self.buf[self.n] = self.pending;
            self.n += 1;
            self.has_pending = false;
        }
        self.flush_buf(ops);
    }
}

/// Receives non-overlapping tokens from a grammar scanner and forwards them to
/// the engine.
pub struct Emitter<'a> {
    core: &'a mut SinkCore,
    ops: &'a mut dyn SinkOps,
    base: u32,
    limit: u32,
}

impl Emitter<'_> {
    /// Returns `true` if the consumer requested early termination (from
    /// [`each_token_while`]).
    #[must_use]
    pub const fn stopped(&self) -> bool {
        self.core.stop
    }

    /// Returns `true` when scanning for a yield-based consumer that can stop
    /// early.
    #[must_use]
    pub const fn can_stop_early(&self) -> bool {
        self.core.can_stop_early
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

    /// Delegates `src[start..end]` to the named language in the active
    /// [`Registry`].
    pub fn embed(
        &mut self,
        src: &str,
        start: usize,
        end: usize,
        lang_name: &str,
        fallback_kind: TokenKind,
    ) {
        let g = self.ops.lookup_grammar(lang_name);
        self.embed_grammar(src, start, end, g.as_ref(), fallback_kind);
    }

    /// Delegates `src[start..end]` to `grammar` with `default_kind` for
    /// unmatched gaps.
    pub fn embed_grammar(
        &mut self,
        src: &str,
        start: usize,
        end: usize,
        grammar: Option<&Grammar>,
        default_kind: TokenKind,
    ) {
        self.embed_with(src, start, end, default_kind, |sub, child| {
            if let Some(g) = grammar {
                g.scan_into(sub, child);
            }
        });
    }

    /// Delegates `src[start..end]` to a custom sub-scanner closure.
    pub fn embed_func(
        &mut self,
        src: &str,
        start: usize,
        end: usize,
        scan: impl FnOnce(&str, &mut Emitter<'_>),
        default_kind: TokenKind,
    ) {
        self.embed_with(src, start, end, default_kind, scan);
    }

    fn embed_with(
        &mut self,
        src: &str,
        start: usize,
        end: usize,
        default_kind: TokenKind,
        scan: impl FnOnce(&str, &mut Emitter<'_>),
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
        if self.core.depth >= MAX_EMBED_DEPTH {
            self.core
                .emit_raw(self.ops, abs_start, abs_end, default_kind);
            self.core.last_end = abs_end;
            return;
        }

        let prev_kind = self.core.default_kind;
        self.core.default_kind = default_kind;
        self.core.depth += 1;
        {
            let mut child = Emitter {
                core: self.core,
                ops: self.ops,
                base: abs_start,
                limit: abs_end,
            };
            scan(&src[start..end], &mut child);
        }
        self.core.depth -= 1;
        self.core.fill_gap(self.ops, abs_end);
        self.core.default_kind = prev_kind;
    }
}

fn run_scan<O: SinkOps>(src: &str, grammar: Option<&Grammar>, mut host: O) {
    if src.is_empty() || src.len() > u32::MAX as usize {
        return;
    }
    let mut core = SinkCore::new(src.len() as u32, host.can_stop_early());
    {
        let mut root = Emitter {
            core: &mut core,
            ops: &mut host,
            base: 0,
            limit: src.len() as u32,
        };
        if let Some(g) = grammar {
            g.scan_into(src, &mut root);
        }
    }
    core.finish(&mut host);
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
    if src.is_empty() {
        return;
    }
    run_scan(src, grammar, EachHost { reg, f });
}

/// Streams tokens while `f` returns `true`, allowing early termination.
pub fn each_token_while(
    src: &str,
    grammar: Option<&Grammar>,
    reg: Option<&Registry>,
    f: impl FnMut(Token) -> bool,
) {
    if src.is_empty() {
        return;
    }
    run_scan(src, grammar, WhileHost { reg, f });
}

/// Appends tokens for `src` onto `dst`. Reusing `dst` across calls avoids
/// allocations.
pub fn tokenize_into(
    dst: &mut Vec<Token>,
    src: &str,
    grammar: Option<&Grammar>,
    reg: Option<&Registry>,
) {
    if src.is_empty() {
        return;
    }
    run_scan(src, grammar, VecHost { reg, dst });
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
