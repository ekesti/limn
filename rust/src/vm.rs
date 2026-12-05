mod compile;
mod exec;
mod pat;
mod quoted;
mod scan;

use std::sync::OnceLock;

pub(crate) use compile::build_vm_grammar;

use crate::cursor::find_byte;
use crate::wordtable::WordTable;
use crate::{Grammar, TokenKind};

pub(crate) struct Table {
    pub(crate) fold_case: bool,
    pub(crate) base: u8,
    pub(crate) groups: &'static [(u8, &'static str)],
}

pub(crate) struct Pool {
    pub(crate) strings: &'static [&'static str],
    pub(crate) masks: &'static [&'static [u8]],
    pub(crate) pat_code: &'static [u8],
    pub(crate) rule_code: &'static [u8],
    compiled_masks: OnceLock<Vec<BitMask>>,
}

impl Pool {
    #[must_use]
    pub(crate) const fn new(
        strings: &'static [&'static str],
        masks: &'static [&'static [u8]],
        pat_code: &'static [u8],
        rule_code: &'static [u8],
    ) -> Self {
        Self {
            strings,
            masks,
            pat_code,
            rule_code,
            compiled_masks: OnceLock::new(),
        }
    }

    pub(super) fn compiled_masks(&'static self) -> &'static [BitMask] {
        self.compiled_masks
            .get_or_init(|| self.masks.iter().map(|m| make_bit_mask(m)).collect())
    }
}

pub(crate) struct VMSpec {
    pub(crate) name: &'static str,
    pub(crate) aliases: &'static [&'static str],
    pub(crate) start_mode: u8,
    pub(crate) pool: &'static Pool,
    pub(crate) tables: &'static [Table],
    pub(crate) embeds: &'static [fn() -> &'static Grammar],
    pub(crate) parent_code: &'static [u8],
    pub(crate) code: &'static [u8],
}

const OP_LIT: u8 = 0;
const OP_WORD: u8 = 1;
const OP_NUMBER: u8 = 2;
const OP_QUOTED: u8 = 3;
const OP_COMMENT: u8 = 4;
const OP_PAT: u8 = 5;
const OP_SHARED_REF: u8 = 6;
const OP_SHARED_REF_TRANS: u8 = 7;

const PAT_OP_RET: u8 = 0;
const PAT_OP_LIT: u8 = 1;
const PAT_OP_LIT_FOLD: u8 = 2;
const PAT_OP_CLASS: u8 = 3;
const PAT_OP_SPAN: u8 = 4;
const PAT_OP_ANY_UTF8: u8 = 5;
const PAT_OP_ASSERT: u8 = 6;
const PAT_OP_CHOICE: u8 = 7;
const PAT_OP_COMMIT: u8 = 8;
const PAT_OP_JUMP: u8 = 9;
const PAT_OP_LOOK: u8 = 10;
const PAT_OP_MARK: u8 = 11;
const PAT_OP_EMIT: u8 = 12;
const PAT_OP_EMIT_TABLE: u8 = 13;
const PAT_OP_EMBED: u8 = 14;
const PAT_OP_BALANCED: u8 = 15;
const PAT_OP_UNTIL: u8 = 16;
const PAT_OP_SCAN_FENCE_CLOSE: u8 = 17;
const PAT_OP_SCAN_DELIM_CLOSE: u8 = 18;
const PAT_OP_SCAN_LINE_CLOSE: u8 = 19;
const PAT_OP_SCAN_INDENT_BLOCK: u8 = 20;
const PAT_OP_SET_LIMIT: u8 = 21;
const PAT_OP_STD_NUM: u8 = 22;
const PAT_OP_SCAN_ESCAPE: u8 = 23;

const HDR_AT_LINE_START: u8 = 1 << 0;
const HDR_PREV_MASK: u8 = 1 << 1;
const HDR_PREV_INVERT: u8 = 1 << 2;
const HDR_TRANS: u8 = 1 << 3;

const LF_CASE_INSENSITIVE: u8 = 1 << 0;
const LF_REQUIRE_SPACE_AFTER: u8 = 1 << 1;
const LF_HAS_NEXT_MASK: u8 = 1 << 2;

const WF_REQUIRE_TABLE_HIT: u8 = 1 << 0;
const WF_CALL_PAREN: u8 = 1 << 1;
const WF_HAS_FALLBACK: u8 = 1 << 3;
const WF_HAS_WORD_TRANS: u8 = 1 << 4;
const WF_HAS_KIND_TRANS: u8 = 1 << 5;

const WC_BEFORE_TABLE: u8 = 0;
const WC_ON_TABLE_HIT: u8 = 1;
const WC_ON_FALLBACK: u8 = 2;

const NF_DOT_LEADING: u8 = 1 << 0;
const NF_HAS_SUFFIX: u8 = 1 << 1;

const Q_ESC_NONE: u8 = 0;
const Q_ESC_BACKSLASH: u8 = 2;
const Q_ESC_DOUBLED: u8 = 3;

const QF_ESC_MASK: u8 = 3;
const QF_MULTILINE: u8 = 1 << 2;
const QF_TRIPLE: u8 = 1 << 3;
const QF_HAS_PREFIX: u8 = 1 << 4;
const QF_PREFIX_FOLD: u8 = 1 << 5;
const QF_HAS_ESC_FLAGS: u8 = 1 << 6;

const CF_BLOCK: u8 = 1 << 0;
const CF_NESTED: u8 = 1 << 1;

const MF_HAS_LIT_GUARD: u8 = 1 << 0;
const MF_HAS_DEFAULT_KIND: u8 = 1 << 1;
const MF_HAS_NEWLINE_TRANS: u8 = 1 << 2;
const MF_HAS_DEFAULT_TRANS: u8 = 1 << 3;
const MF_HAS_FAST_IDENT: u8 = 1 << 4;
const MF_HAS_IDENT_GUARD: u8 = 1 << 5;
const MF_HAS_FAST_QUOTED: u8 = 1 << 6;
const MF_HAS_FAST_NUM: u8 = 1 << 7;

const TR_STAY: u8 = 0;
const TR_SET: u8 = 1;
const TR_PUSH: u8 = 2;
const TR_POP: u8 = 3;
const TR_RESET: u8 = 4;
const TR_POP_RECONSUME: u8 = 5;
const TR_PUSH_RET: u8 = 6;
const TR_SET_RECONSUME: u8 = 7;

const ACT_SKIP_WS: u8 = 0;
const ACT_SKIP_WS_NL: u8 = 1;
const ACT_DEFAULT_RUN: u8 = 2;
const ACT_NEWLINE: u8 = 3;
const ACT_IDENT_SIMPLE: u8 = 4;
const ACT_IDENT_FAST: u8 = 5;
const ACT_IDENT_GUARD: u8 = 6;
const ACT_NUMBER_FAST: u8 = 7;
const ACT_POP_RECONSUME: u8 = 8;
const ACT_QUOTED_FAST0: u8 = 9;
const ACT_QUOTED_FAST1: u8 = 10;
const ACT_LIT_GUARD: u8 = 11;
const ACT_EMIT_SINGLE_BASE: u8 = 12;
const ACT_EMIT_TRANS_BASE: u8 = 29;
const ACT_DIRECT_BASE: u8 = 45;
const ACT_CHAIN_BASE: u8 = 160;
const MAX_WORD_CHECKS: usize = 3;
const NO_MASK: u8 = 0xff;
const NO_RULE: u8 = 0xff;
const NO_TABLE: u8 = 0xff;
const NO_OFF: u16 = 0xffff;

type BitMask = [u64; 4];

const EMPTY_MASK: BitMask = [0; 4];

fn make_bit_mask(ranges: &[u8]) -> BitMask {
    let mut m = [0u64; 4];
    let mut i = 0usize;
    while i + 1 < ranges.len() {
        let lo = ranges[i];
        let hi = ranges[i + 1];
        for b in lo..=hi {
            m[(b >> 6) as usize] |= 1u64 << (b & 63);
        }
        i += 2;
    }
    m
}

#[inline]
const fn has_bit(m: &BitMask, b: u8) -> bool {
    (m[(b >> 6) as usize] & (1u64 << (b & 63))) != 0
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct VMTrans {
    op: u8,
    mode: u8,
    ret_mode: u8,
}

impl Default for VMTrans {
    fn default() -> Self {
        Self {
            op: TR_STAY,
            mode: 0,
            ret_mode: 0xff,
        }
    }
}

#[derive(Clone)]
struct VMWordTrans {
    word: &'static [u8],
    trans: VMTrans,
}

#[derive(Clone, Copy)]
struct VMWordCheck {
    when: u8,
    kind: TokenKind,
    consume: bool,
    no_space: bool,
    skip_table: u8,
    guard_mask: u8,
    pat_off: u16,
}

impl Default for VMWordCheck {
    fn default() -> Self {
        Self {
            when: 0,
            kind: TokenKind::Plain,
            consume: false,
            no_space: false,
            skip_table: NO_TABLE,
            guard_mask: NO_MASK,
            pat_off: 0,
        }
    }
}

#[derive(Clone, Copy)]
enum RuleRef {
    Lit(u8),
    Word(u8),
    Num(u8),
    Quoted(u8),
    Comment(u8),
    Pat(u8),
}

struct LitRule {
    hdr: u8,
    prev_mask: u8,
    emit: TokenKind,
    flags: u8,
    next_mask: u8,
    trans: VMTrans,
    lits: Vec<&'static [u8]>,
}

struct WordRule {
    hdr: u8,
    prev_mask: u8,
    flags: u8,
    cont_mask: u8,
    table_idx: u8,
    fallback_kind: TokenKind,
    kind_trans_kind: TokenKind,
    n_checks: u8,
    trans: VMTrans,
    kind_trans: VMTrans,
    word_trans_fold: bool,
    wt_first_mask: BitMask,
    word_trans: Vec<VMWordTrans>,
    checks: [VMWordCheck; MAX_WORD_CHECKS],
}

struct NumRule {
    hdr: u8,
    prev_mask: u8,
    flags: u8,
    suffix_mask: u8,
    trans: VMTrans,
    suffix_pat: u16,
}

struct QuotedRule {
    hdr: u8,
    prev_mask: u8,
    quote_byte: u8,
    emit: TokenKind,
    flags: u8,
    esc_flags: u8,
    stop_mask: u8,
    trans: VMTrans,
    prefix: &'static [u8],
}

struct CommentRule {
    hdr: u8,
    prev_mask: u8,
    flags: u8,
    trans: VMTrans,
    open: &'static [u8],
    close_str: &'static [u8],
    lits: Vec<&'static [u8]>,
}

struct PatRule {
    hdr: u8,
    prev_mask: u8,
    trans: VMTrans,
    pat_off: u16,
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct FastSingleLit {
    emit: TokenKind,
    trans: VMTrans,
}

#[derive(Clone, Copy)]
struct FastLitGuard {
    mask_idx: u8,
    chain_idx: u8,
    emit: TokenKind,
    trans: VMTrans,
}

struct CompiledMode {
    action: [u8; 256],
    default_kind: TokenKind,
    newline_tr: VMTrans,
    default_tr: VMTrans,
    num_trans: VMTrans,
    num_suffix_mask: u8,
    num_suffix_pat: u16,
    fast_ident_idx: u8,
    fast_quoted_idx: [u8; 2],
    ident_guard_mask: u8,
    guard_chain_off: u16,
    fast_single_off: u16,
    chains_off: u16,
    lit_guards_off: u16,
}

impl Default for CompiledMode {
    fn default() -> Self {
        Self {
            action: [0; 256],
            default_kind: TokenKind::Plain,
            newline_tr: VMTrans::default(),
            default_tr: VMTrans::default(),
            num_trans: VMTrans::default(),
            num_suffix_mask: NO_MASK,
            num_suffix_pat: 0,
            fast_ident_idx: NO_RULE,
            fast_quoted_idx: [NO_RULE; 2],
            ident_guard_mask: NO_MASK,
            guard_chain_off: NO_OFF,
            fast_single_off: 0,
            chains_off: 0,
            lit_guards_off: 0,
        }
    }
}

struct CompiledVM {
    tables: Vec<WordTable>,
    strings: &'static [&'static str],
    masks: &'static [BitMask],
    pat_code: &'static [u8],
    rule_refs: Vec<RuleRef>,
    lits: Vec<LitRule>,
    words: Vec<WordRule>,
    nums: Vec<NumRule>,
    quoted: Vec<QuotedRule>,
    comments: Vec<CommentRule>,
    pats: Vec<PatRule>,
    fast_single_pool: Vec<FastSingleLit>,
    lit_guard_pool: Vec<FastLitGuard>,
    chains_pool: Vec<&'static [u8]>,
    guard_chain_pool: Vec<u8>,
    modes: Vec<CompiledMode>,
    embeds: &'static [fn() -> &'static Grammar],
    start_mode: u8,
}

impl CompiledVM {
    #[inline]
    fn chain_at(&self, m: &CompiledMode, c_idx: usize) -> &'static [u8] {
        self.chains_pool[m.chains_off as usize + c_idx]
    }

    #[inline]
    fn guard_chain_byte(&self, m: &CompiledMode, b: u8) -> usize {
        self.guard_chain_pool[m.guard_chain_off as usize + b as usize] as usize
    }
}

#[inline]
fn find_nl(src: &[u8], start: usize, limit: usize) -> usize {
    find_byte(&src[start..limit], b'\n')
        .map(|nl| start + nl)
        .unwrap_or(limit)
}

#[inline]
const fn wt_tag(first: u8, last: u8, len: usize, fold: bool) -> u8 {
    let f = if fold {
        first.to_ascii_lowercase()
    } else {
        first
    };
    let l = if fold {
        last.to_ascii_lowercase()
    } else {
        last
    };
    f ^ (l << 3) ^ ((len as u8).wrapping_mul(17))
}

#[inline]
fn lookup_word_trans<'a>(w: &[u8], list: &'a [VMWordTrans], fold: bool) -> Option<&'a VMWordTrans> {
    if fold {
        list.iter().find(|wt| wt.word.eq_ignore_ascii_case(w))
    } else {
        list.iter().find(|wt| wt.word == w)
    }
}

#[inline]
const fn is_word_space(c: u8) -> bool {
    matches!(c, b' ' | b'\t' | b'\r' | b'\n')
}

#[inline]
fn skip_hspace(src: &[u8], mut pos: usize) -> usize {
    while pos < src.len() && src[pos] <= b' ' && matches!(src[pos], b' ' | b'\t') {
        pos += 1;
    }
    pos
}

#[inline]
fn match_prefix(src: &[u8], pos: usize, pat: &[u8], fold: bool) -> bool {
    if src.len() - pos < pat.len() {
        return false;
    }
    let s = &src[pos..pos + pat.len()];
    if fold {
        s.eq_ignore_ascii_case(pat)
    } else {
        s == pat
    }
}

#[inline]
fn skip_utf8_char(src: &[u8], pos: usize) -> usize {
    let mut end = pos + 1;
    while end < src.len() && (src[end] & 0xc0) == 0x80 {
        end += 1;
    }
    end
}
