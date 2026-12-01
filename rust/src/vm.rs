mod compile;
mod exec;
mod pat;
mod quoted;
mod scan;

pub use compile::build_vm_grammar;

use crate::cursor::find_byte;
use crate::wordtable::WordTable;
use crate::{Grammar, TokenKind};

pub struct Table {
    pub fold_case: bool,
    pub groups: &'static [(u8, &'static str)],
}

pub struct VMSpec {
    pub name: &'static str,
    pub aliases: &'static [&'static str],
    pub start_mode: u8,
    pub tables: &'static [Table],
    pub strings: &'static [&'static str],
    pub masks: &'static [&'static [u8]],
    pub embeds: &'static [fn() -> &'static Grammar],
    pub pat_code: &'static [u8],
    pub code: &'static [u8],
}

const OP_LIT: u8 = 0;
const OP_WORD: u8 = 1;
const OP_NUMBER: u8 = 2;
const OP_QUOTED: u8 = 3;
const OP_COMMENT: u8 = 4;
const OP_PAT: u8 = 5;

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
const PAT_OP_SCAN_INLINE_CLOSE: u8 = 19;
const PAT_OP_SCAN_LINE_CLOSE: u8 = 20;
const PAT_OP_SCAN_INDENT_BLOCK: u8 = 21;
const PAT_OP_SET_LIMIT: u8 = 22;
const PAT_OP_STD_NUM: u8 = 23;
const PAT_OP_SCAN_ESCAPE: u8 = 24;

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

const CF_BLOCK: u8 = 1 << 0;
const CF_NESTED: u8 = 1 << 1;
const CF_HAS_TABLE: u8 = 1 << 2;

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
const MAX_EMIT_TRANS_SLOTS: usize = 16;
const MAX_WORD_CHECKS: usize = 3;

const fn token_kind(v: u8) -> TokenKind {
    match v {
        1 => TokenKind::Keyword,
        2 => TokenKind::Type,
        3 => TokenKind::Constant,
        4 => TokenKind::Number,
        5 => TokenKind::String,
        6 => TokenKind::Escape,
        7 => TokenKind::Comment,
        8 => TokenKind::Func,
        9 => TokenKind::Variable,
        10 => TokenKind::Property,
        11 => TokenKind::Operator,
        12 => TokenKind::Punctuation,
        13 => TokenKind::Section,
        14 => TokenKind::Inserted,
        15 => TokenKind::Deleted,
        16 => TokenKind::Error,
        _ => TokenKind::Plain,
    }
}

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
    skip_table: i8,
    guard: BitMask,
    pat_off: u16,
}

impl Default for VMWordCheck {
    fn default() -> Self {
        Self {
            when: 0,
            kind: TokenKind::Plain,
            consume: false,
            skip_table: -1,
            guard: EMPTY_MASK,
            pat_off: 0,
        }
    }
}

struct VMRule {
    op: u8,
    hdr: u8,
    prev_mask: BitMask,
    trans: VMTrans,
    emit: TokenKind,
    sub8: u8,
    lits: Vec<&'static [u8]>,
    next_mask: BitMask,
    cont_mask: BitMask,
    table_idx: i8,
    word_trans_fold: bool,
    fallback_kind: TokenKind,
    word_trans: Vec<VMWordTrans>,
    kind_trans_kind: TokenKind,
    kind_trans: VMTrans,
    n_checks: u8,
    checks: [VMWordCheck; MAX_WORD_CHECKS],
    quote_byte: u8,
    open: &'static [u8],
    close_str: &'static [u8],
    pat_off: u16,
}

impl Default for VMRule {
    fn default() -> Self {
        Self {
            op: 0,
            hdr: 0,
            prev_mask: EMPTY_MASK,
            trans: VMTrans::default(),
            emit: TokenKind::Plain,
            sub8: 0,
            lits: Vec::new(),
            next_mask: EMPTY_MASK,
            cont_mask: EMPTY_MASK,
            table_idx: -1,
            word_trans_fold: false,
            fallback_kind: TokenKind::Plain,
            word_trans: Vec::new(),
            kind_trans_kind: TokenKind::Plain,
            kind_trans: VMTrans::default(),
            n_checks: 0,
            checks: [VMWordCheck::default(); MAX_WORD_CHECKS],
            quote_byte: 0,
            open: b"",
            close_str: b"",
            pat_off: 0,
        }
    }
}

struct FastIdentInfo {
    cont: [u8; 256],
    table_idx: i8,
    simple: bool,
    call_paren: bool,
    n_checks: u8,
    checks: [VMWordCheck; MAX_WORD_CHECKS],
    fallback_kind: TokenKind,
    wt_first_mask: BitMask,
    word_trans_fold: bool,
    word_trans: Vec<VMWordTrans>,
    non_table_wt_mask: BitMask,
    non_table_word_trans: Vec<VMWordTrans>,
    kind_trans_kind: TokenKind,
    kind_trans: VMTrans,
    trans: VMTrans,
}

impl Default for FastIdentInfo {
    fn default() -> Self {
        Self {
            cont: [0; 256],
            table_idx: -1,
            simple: false,
            call_paren: false,
            n_checks: 0,
            checks: [VMWordCheck::default(); MAX_WORD_CHECKS],
            fallback_kind: TokenKind::Plain,
            wt_first_mask: EMPTY_MASK,
            word_trans_fold: false,
            word_trans: Vec::new(),
            non_table_wt_mask: EMPTY_MASK,
            non_table_word_trans: Vec::new(),
            kind_trans_kind: TokenKind::Plain,
            kind_trans: VMTrans::default(),
            trans: VMTrans::default(),
        }
    }
}

#[derive(Clone, Copy)]
struct FastQuotedInfo {
    stop: [u8; 256],
    quote_byte: u8,
    emit: TokenKind,
    esc_mode: u8,
    multiline: bool,
    trans: VMTrans,
}

impl Default for FastQuotedInfo {
    fn default() -> Self {
        Self {
            stop: [0; 256],
            quote_byte: 0,
            emit: TokenKind::Plain,
            esc_mode: Q_ESC_NONE,
            multiline: false,
            trans: VMTrans::default(),
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct FastSingleLit {
    emit: TokenKind,
    trans: VMTrans,
}

impl Default for FastSingleLit {
    fn default() -> Self {
        Self {
            emit: TokenKind::Plain,
            trans: VMTrans::default(),
        }
    }
}

#[derive(Clone, Copy)]
struct FastLitGuard {
    mask: BitMask,
    chain_idx: u8,
    emit: TokenKind,
    trans: VMTrans,
}

struct CompiledMode {
    action: [u8; 256],
    fast_single: [FastSingleLit; MAX_EMIT_TRANS_SLOTS],
    default_kind: TokenKind,
    newline_tr: VMTrans,
    default_tr: VMTrans,
    num_trans: VMTrans,
    num_suffix_mask: Option<u8>,
    num_suffix_pat: u16,
    ident_guard_mask: BitMask,
    chains: Vec<&'static [u8]>,
    lit_guards: Vec<FastLitGuard>,
    guard_chain: [u8; 256],
    fast_ident: FastIdentInfo,
    fast_quoted: [FastQuotedInfo; 2],
}

impl Default for CompiledMode {
    fn default() -> Self {
        Self {
            action: [0; 256],
            guard_chain: [0; 256],
            ident_guard_mask: EMPTY_MASK,
            lit_guards: Vec::new(),
            chains: Vec::new(),
            default_kind: TokenKind::Plain,
            newline_tr: VMTrans::default(),
            default_tr: VMTrans::default(),
            num_trans: VMTrans::default(),
            num_suffix_mask: None,
            num_suffix_pat: 0,
            fast_ident: FastIdentInfo::default(),
            fast_quoted: [FastQuotedInfo::default(); 2],
            fast_single: [FastSingleLit::default(); MAX_EMIT_TRANS_SLOTS],
        }
    }
}

struct CompiledVM {
    tables: Vec<WordTable>,
    strings: &'static [&'static str],
    masks: Vec<BitMask>,
    pat_code: &'static [u8],
    rules: Vec<VMRule>,
    modes: Vec<CompiledMode>,
    embeds: &'static [fn() -> &'static Grammar],
    start_mode: u8,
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
