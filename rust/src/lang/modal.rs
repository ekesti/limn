#![allow(dead_code)]

use super::shared::{
    STR_ESCAPES, STR_MULTILINE, STR_RAW, is_hex_or_num_byte, is_hyphen_ident_cont,
    looks_like_number, next_rune_end, scan_string_kind,
};
use crate::cursor::{
    Cursor, emit_comment_with_todo, find_byte, has_call_paren, is_digit, scan_number,
};
use crate::{Emitter, Grammar, TokenKind, WordGroup, WordTable};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum TransOp {
    Stay,
    Set,
    Push,
    Pop,
    Reset,
    ResetIfEmpty,
    PopReconsume,
}

#[derive(Clone, Copy)]
pub struct ModalTrans {
    pub op: TransOp,
    pub mode: u8,
    pub ret_mode: u8,
}

pub const STAY: ModalTrans = ModalTrans {
    op: TransOp::Stay,
    mode: 0,
    ret_mode: 0xff,
};

pub const POP_RE: ModalTrans = ModalTrans {
    op: TransOp::PopReconsume,
    mode: 0,
    ret_mode: 0xff,
};

pub const fn set(mode: u8) -> ModalTrans {
    ModalTrans {
        op: TransOp::Set,
        mode,
        ret_mode: 0xff,
    }
}

pub const fn push(mode: u8) -> ModalTrans {
    ModalTrans {
        op: TransOp::Push,
        mode,
        ret_mode: 0xff,
    }
}

pub const fn push_ret(mode: u8, ret_mode: u8) -> ModalTrans {
    ModalTrans {
        op: TransOp::Push,
        mode,
        ret_mode,
    }
}

pub const fn pop(mode: u8) -> ModalTrans {
    ModalTrans {
        op: TransOp::Pop,
        mode,
        ret_mode: 0xff,
    }
}

pub const fn reset(mode: u8) -> ModalTrans {
    ModalTrans {
        op: TransOp::Reset,
        mode,
        ret_mode: 0xff,
    }
}

pub const fn reset_empty(mode: u8) -> ModalTrans {
    ModalTrans {
        op: TransOp::ResetIfEmpty,
        mode,
        ret_mode: 0xff,
    }
}

pub struct WordTrans {
    pub word: &'static str,
    pub trans: ModalTrans,
}

pub type WT = WordTrans;

#[derive(Clone, Copy)]
pub enum RuleKind {
    Lit,
    CommentEol,
    CommentBlock,
    Quoted,
    Balanced,
    Prefixed,
    Word,
    Number,
    SpanToEol,
}

pub type K = RuleKind;

#[derive(Clone, Copy)]
pub enum NumStyle {
    Standard,
    SimpleFloat,
    TomlNum,
    JsonNum,
    CssNum,
    AsmDollarNum,
}

pub type NS = NumStyle;

pub const CC_ALPHA: u8 = 1 << 0;
pub const CC_DIGIT: u8 = 1 << 1;
pub const CC_UNDER: u8 = 1 << 2;
pub const CC_NONASCII: u8 = 1 << 3;
pub const CC_HYPHEN: u8 = 1 << 4;
pub const CC_DOT: u8 = 1 << 5;
pub const CC_COLON: u8 = 1 << 6;
pub const CC_NONSPACE: u8 = 1 << 7;
pub const CC_IDENT_START: u8 = CC_ALPHA | CC_UNDER | CC_NONASCII;
pub const CC_IDENT_CONT: u8 = CC_ALPHA | CC_DIGIT | CC_UNDER | CC_NONASCII;

const fn build_byte_cc() -> [u8; 256] {
    let mut t = [0u8; 256];
    let mut b = 0usize;
    while b < 256 {
        let mut c = 0u8;
        let ch = b as u8;
        if (ch >= b'a' && ch <= b'z') || (ch >= b'A' && ch <= b'Z') {
            c |= CC_ALPHA;
        } else if ch >= b'0' && ch <= b'9' {
            c |= CC_DIGIT;
        } else if ch == b'_' {
            c |= CC_UNDER;
        } else if ch >= 0x80 {
            c |= CC_NONASCII;
        } else if ch == b'-' {
            c |= CC_HYPHEN;
        } else if ch == b'.' {
            c |= CC_DOT;
        } else if ch == b':' {
            c |= CC_COLON;
        }
        if ch != b' ' && ch != b'\t' && ch != b'\r' && ch != b'\n' {
            c |= CC_NONSPACE;
        }
        t[b] = c;
        b += 1;
    }
    t
}

static BYTE_CC: [u8; 256] = build_byte_cc();

pub const F_AT_LINE_START: u32 = 1 << 0;
pub const F_LINE_START_OR_SPACE: u32 = 1 << 1;
pub const F_REQUIRE_SPACE_OR_EOF: u32 = 1 << 2;
pub const F_CASE_INSENSITIVE: u32 = 1 << 3;
pub const F_EMIT_TODO: u32 = 1 << 4;
pub const F_NESTED: u32 = 1 << 5;
pub const F_MULTILINE: u32 = 1 << 6;
pub const F_RAW: u32 = 1 << 7;
pub const F_ESCAPES: u32 = 1 << 8;
pub const F_DOUBLED_QUOTE: u32 = 1 << 9;
pub const F_TRIPLE: u32 = 1 << 10;
pub const F_TO_EOL: u32 = 1 << 11;
pub const F_REQ_NONEMPTY_UNCLOSE: u32 = 1 << 12;
pub const F_LOOKAHEAD_COLON_PROP: u32 = 1 << 13;
pub const F_HEX_COLOR_CHECK: u32 = 1 << 14;
pub const F_REQUIRE_DELIM: u32 = 1 << 15;
pub const F_REQUIRE_TABLE_HIT: u32 = 1 << 16;
pub const F_TRIM_RIGHT: u32 = 1 << 17;
pub const F_CALL_PAREN_NO_SPACE: u32 = 1 << 18;
pub const F_CALL_PAREN_SPACES: u32 = 1 << 19;
pub const F_REPEAT_PREFIX: u32 = 1 << 20;
pub const F_REQUIRE_SPACE_AFTER: u32 = 1 << 21;
pub const F_NEXT_RUNE: u32 = 1 << 22;
pub const F_BAT_PERCENT: u32 = 1 << 23;
pub const F_BAREWORD: u32 = 1 << 24;
pub const F_SIGNED: u32 = 1 << 25;
pub const F_STRICT_NUM: u32 = 1 << 26;

pub struct WordTableSpec {
    pub fold_case: bool,
    pub groups: &'static [(TokenKind, &'static str)],
}

pub type Table = WordTableSpec;

pub struct ModalRuleSpec {
    pub kind: RuleKind,
    pub lits: &'static [&'static str],
    pub open: &'static str,
    pub close: &'static str,
    pub delim_bytes: &'static [u8],
    pub boundary_bytes: &'static [u8],
    pub stop_bytes: &'static [u8],
    pub units: &'static [&'static str],
    pub emit: TokenKind,
    pub fallback_kind: TokenKind,
    pub lookahead_colon_kind: TokenKind,
    pub suffix_colon_kind: TokenKind,
    pub trans: ModalTrans,
    pub suffix_colon_trans: ModalTrans,
    pub word_trans: &'static [WordTrans],
    pub table_idx: i8,
    pub num_style: NumStyle,
    pub quote_byte: u8,
    pub close_byte: u8,
    pub start_cc: u8,
    pub cont_cc: u8,
    pub prev_not: u8,
    pub flags: u32,
}

pub type Rule = ModalRuleSpec;

pub const R: ModalRuleSpec = ModalRuleSpec {
    kind: RuleKind::Lit,
    lits: &[],
    open: "",
    close: "",
    delim_bytes: &[],
    boundary_bytes: &[],
    stop_bytes: &[],
    units: &[],
    emit: TokenKind::Plain,
    fallback_kind: TokenKind::Plain,
    lookahead_colon_kind: TokenKind::Plain,
    suffix_colon_kind: TokenKind::Plain,
    trans: STAY,
    suffix_colon_trans: STAY,
    word_trans: &[],
    table_idx: -1,
    num_style: NumStyle::Standard,
    quote_byte: 0,
    close_byte: 0,
    start_cc: 0,
    cont_cc: 0,
    prev_not: 0,
    flags: 0,
};

pub struct ModalModeSpec {
    pub default_kind: TokenKind,
    pub skip_spaces: bool,
    pub newline_trans: ModalTrans,
    pub default_trans: ModalTrans,
    pub rules: &'static [u8],
}

pub type Mode = ModalModeSpec;

pub const M: ModalModeSpec = ModalModeSpec {
    default_kind: TokenKind::Plain,
    skip_spaces: false,
    newline_trans: STAY,
    default_trans: STAY,
    rules: &[],
};

pub struct ModalSpec {
    pub name: &'static str,
    pub aliases: &'static [&'static str],
    pub tables: &'static [WordTableSpec],
    pub rules: &'static [ModalRuleSpec],
    pub modes: &'static [ModalModeSpec],
}

pub type Spec = ModalSpec;

struct CompiledRule {
    spec: &'static ModalRuleSpec,
    boundary_mask: [bool; 256],
    delim_mask: [bool; 256],
    stop_mask: [bool; 256],
    unit_single_pct: bool,
}

struct CompiledMode {
    spec: &'static ModalModeSpec,
    dispatch: [u32; 256],
    rule_idx: [u8; 32],
}

struct CompiledModal {
    tables: Vec<WordTable>,
    rules: Vec<CompiledRule>,
    modes: Vec<CompiledMode>,
}

fn make_byte_mask(bytes: &[u8]) -> [bool; 256] {
    let mut m = [false; 256];
    for &b in bytes {
        m[b as usize] = true;
    }
    m
}

fn set_lit_lead(dispatch: &mut [u32; 256], bit: u32, first: u8, fold: bool) {
    if fold && first.is_ascii_alphabetic() {
        dispatch[(first | 32) as usize] |= bit;
        dispatch[(first & !32) as usize] |= bit;
        return;
    }
    dispatch[first as usize] |= bit;
}

fn compile_modal(spec: &'static ModalSpec) -> CompiledModal {
    let tables = spec
        .tables
        .iter()
        .map(|ts| {
            let groups: Vec<WordGroup> = ts
                .groups
                .iter()
                .map(|&(kind, words)| WordGroup { kind, words })
                .collect();
            WordTable::new(ts.fold_case, &groups)
        })
        .collect();

    let rules: Vec<CompiledRule> = spec
        .rules
        .iter()
        .map(|rs| CompiledRule {
            spec: rs,
            boundary_mask: make_byte_mask(rs.boundary_bytes),
            delim_mask: make_byte_mask(rs.delim_bytes),
            stop_mask: make_byte_mask(rs.stop_bytes),
            unit_single_pct: rs.units.len() == 1 && rs.units[0] == "%",
        })
        .collect();

    let mut modes = Vec::with_capacity(spec.modes.len());
    for ms in spec.modes {
        let mut dispatch = [0u32; 256];
        let mut rule_idx = [0u8; 32];

        for (ri, &pool_idx) in ms.rules.iter().enumerate() {
            rule_idx[ri] = pool_idx;
            let cr = &rules[pool_idx as usize];
            let rs = cr.spec;
            let bit = 1u32 << ri;

            match rs.kind {
                RuleKind::Lit | RuleKind::CommentEol => {
                    let fold = (rs.flags & F_CASE_INSENSITIVE) != 0;
                    for &lit in rs.lits {
                        if let Some(&first) = lit.as_bytes().first() {
                            set_lit_lead(&mut dispatch, bit, first, fold);
                        }
                    }
                }
                RuleKind::CommentBlock | RuleKind::Balanced | RuleKind::SpanToEol => {
                    if let Some(&first) = rs.open.as_bytes().first() {
                        dispatch[first as usize] |= bit;
                    }
                }
                RuleKind::Quoted | RuleKind::Prefixed => {
                    dispatch[rs.quote_byte as usize] |= bit;
                }
                RuleKind::Word => {
                    if (rs.flags & (F_BAREWORD | F_TO_EOL)) != 0 {
                        for b in 0..=255u8 {
                            if !cr.stop_mask[b as usize] {
                                dispatch[b as usize] |= bit;
                            }
                        }
                    } else {
                        for b in 0..=255u8 {
                            if (BYTE_CC[b as usize] & rs.start_cc) != 0 {
                                dispatch[b as usize] |= bit;
                            }
                        }
                    }
                }
                RuleKind::Number => {
                    for b in b'0'..=b'9' {
                        dispatch[b as usize] |= bit;
                    }
                    match rs.num_style {
                        NumStyle::TomlNum => {
                            if (rs.flags & F_SIGNED) != 0 {
                                dispatch[b'+' as usize] |= bit;
                                dispatch[b'-' as usize] |= bit;
                            }
                        }
                        NumStyle::JsonNum => dispatch[b'-' as usize] |= bit,
                        NumStyle::CssNum => dispatch[b'.' as usize] |= bit,
                        NumStyle::AsmDollarNum => dispatch[b'$' as usize] |= bit,
                        _ => {}
                    }
                }
            }
        }

        modes.push(CompiledMode {
            spec: ms,
            dispatch,
            rule_idx,
        });
    }

    CompiledModal {
        tables,
        rules,
        modes,
    }
}

fn is_hex_color(bytes: &[u8]) -> bool {
    matches!(bytes.len(), 3 | 4 | 6 | 8) && bytes.iter().all(|b| b.is_ascii_hexdigit())
}

fn match_close_byte(bytes: &[u8], end: usize, close_byte: u8) -> usize {
    if close_byte == 0 {
        return end;
    }
    if end < bytes.len() && bytes[end] == close_byte {
        end + 1
    } else {
        0
    }
}

fn scan_prefixed_body(
    src: &str,
    pos: usize,
    start_cc: u8,
    cont_cc: u8,
    close_byte: u8,
    flags: u32,
) -> usize {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if (flags & F_NEXT_RUNE) != 0 {
        return if pos + 1 < n {
            next_rune_end(src, pos + 1)
        } else {
            0
        };
    }
    if (flags & F_BAT_PERCENT) != 0 {
        if pos + 2 < n && bytes[pos + 1] == b'%' && bytes[pos + 2].is_ascii_alphabetic() {
            return pos + 3;
        }
        if pos + 2 < n && bytes[pos + 1] == b'~' && bytes[pos + 2].is_ascii_alphanumeric() {
            let mut end = pos + 3;
            while end < n && bytes[end].is_ascii_alphanumeric() {
                end += 1;
            }
            return end;
        }
        if pos + 1 < n && (is_digit(bytes[pos + 1]) || bytes[pos + 1] == b'*') {
            return pos + 2;
        }
        if pos + 1 < n && (BYTE_CC[bytes[pos + 1] as usize] & CC_IDENT_START) != 0 {
            let mut end = pos + 2;
            while end < n && (BYTE_CC[bytes[end] as usize] & CC_IDENT_CONT) != 0 {
                end += 1;
            }
            if end < n && bytes[end] == b'%' {
                return end + 1;
            }
        }
        return 0;
    }
    if pos + 1 >= n || (BYTE_CC[bytes[pos + 1] as usize] & start_cc) == 0 {
        return 0;
    }
    let mut end = pos + 2;
    while end < n && (BYTE_CC[bytes[end] as usize] & cont_cc) != 0 {
        end += 1;
    }
    match_close_byte(bytes, end, close_byte)
}

fn is_word_space(c: u8) -> bool {
    matches!(c, b' ' | b'\t' | b'\r' | b'\n')
}

fn match_prefix(bytes: &[u8], pos: usize, pat: &[u8], fold: bool) -> bool {
    if bytes.len() - pos < pat.len() {
        return false;
    }
    if !fold {
        return bytes[pos..].starts_with(pat);
    }
    bytes[pos..pos + pat.len()].eq_ignore_ascii_case(pat)
}

fn apply_trans(mode: u8, stack: &mut [u8; 32], sp: &mut usize, tr: ModalTrans) -> u8 {
    match tr.op {
        TransOp::Set => tr.mode,
        TransOp::Push => {
            if *sp < stack.len() {
                stack[*sp] = if tr.ret_mode == 0xff {
                    mode
                } else {
                    tr.ret_mode
                };
                *sp += 1;
            }
            tr.mode
        }
        TransOp::Pop => {
            if *sp > 0 {
                *sp -= 1;
                stack[*sp]
            } else {
                tr.mode
            }
        }
        TransOp::Reset => {
            *sp = 0;
            tr.mode
        }
        TransOp::ResetIfEmpty => {
            if *sp == 0 {
                tr.mode
            } else {
                mode
            }
        }
        TransOp::Stay | TransOp::PopReconsume => mode,
    }
}

fn lookup_word_trans(w: &str, list: &[WordTrans]) -> Option<ModalTrans> {
    for wt in list {
        if wt.word == w {
            return Some(wt.trans);
        }
    }
    None
}

fn scan_toml_number(bytes: &[u8], pos: usize, signed: bool) -> Option<usize> {
    let n = bytes.len();
    let mut i = pos;
    if signed && i < n && matches!(bytes[i], b'+' | b'-') {
        if i + 1 >= n || !is_digit(bytes[i + 1]) {
            return None;
        }
        i += 1;
    }
    while i < n && (is_digit(bytes[i]) || matches!(bytes[i], b'.' | b'_' | b'e' | b'E')) {
        i += 1;
    }
    while i < n
        && (is_digit(bytes[i])
            || matches!(
                bytes[i],
                b'.' | b'_' | b'-' | b':' | b'T' | b'Z' | b'+' | b'x' | b'o' | b'b'
            )
            || bytes[i].is_ascii_hexdigit())
    {
        i += 1;
    }
    Some(i)
}

fn scan_tex_digits(bytes: &[u8], pos: usize) -> usize {
    let n = bytes.len();
    let mut i = pos;
    while i < n && is_digit(bytes[i]) {
        i += 1;
    }
    if i + 1 < n && bytes[i] == b'.' && is_digit(bytes[i + 1]) {
        i += 1;
        while i < n && is_digit(bytes[i]) {
            i += 1;
        }
    }
    i
}

fn exec_rule(
    src: &str,
    pos: usize,
    line_start: bool,
    cr: &CompiledRule,
    tables: &[WordTable],
    e: &mut Emitter<'_>,
) -> Option<(usize, ModalTrans)> {
    let rs = cr.spec;
    let bytes = src.as_bytes();
    let n = bytes.len();

    if (rs.flags & F_AT_LINE_START) != 0 && !line_start {
        return None;
    }
    if (rs.flags & F_LINE_START_OR_SPACE) != 0 && !line_start && !is_word_space(bytes[pos - 1]) {
        return None;
    }
    if rs.prev_not != 0 && pos > 0 && (BYTE_CC[bytes[pos - 1] as usize] & rs.prev_not) != 0 {
        return None;
    }
    if !rs.boundary_bytes.is_empty() && pos > 0 && !cr.boundary_mask[bytes[pos - 1] as usize] {
        return None;
    }

    match rs.kind {
        RuleKind::Lit => {
            let fold = (rs.flags & F_CASE_INSENSITIVE) != 0;
            for &lit in rs.lits {
                let pat = lit.as_bytes();
                if match_prefix(bytes, pos, pat, fold) {
                    let end = pos + pat.len();
                    if (rs.flags & F_REQUIRE_SPACE_AFTER) != 0
                        && end < n
                        && !is_word_space(bytes[end])
                    {
                        continue;
                    }
                    if rs.emit != TokenKind::Plain {
                        e.emit(pos, end, rs.emit);
                    }
                    return Some((end, rs.trans));
                }
            }
            None
        }
        RuleKind::CommentEol => {
            let fold = (rs.flags & F_CASE_INSENSITIVE) != 0;
            let req_space = (rs.flags & F_REQUIRE_SPACE_OR_EOF) != 0;
            for &lit in rs.lits {
                let pat = lit.as_bytes();
                if match_prefix(bytes, pos, pat, fold) {
                    let after = pos + pat.len();
                    if req_space && after < n && !is_word_space(bytes[after]) {
                        continue;
                    }
                    let end = match find_byte(&bytes[after..], b'\n') {
                        Some(nl) => after + nl,
                        None => n,
                    };
                    if (rs.flags & F_EMIT_TODO) != 0 {
                        emit_comment_with_todo(src, pos, end, e);
                    } else {
                        e.emit(pos, end, TokenKind::Comment);
                    }
                    return Some((end, rs.trans));
                }
            }
            None
        }
        RuleKind::CommentBlock => {
            if !bytes[pos..].starts_with(rs.open.as_bytes()) {
                return None;
            }
            let mut cur = Cursor {
                src,
                pos: pos + rs.open.len(),
            };
            if (rs.flags & F_NESTED) != 0 {
                cur.scan_nested_comment(rs.open, rs.close);
            } else {
                cur.scan_until(rs.close);
            }
            if (rs.flags & F_EMIT_TODO) != 0 {
                emit_comment_with_todo(src, pos, cur.pos, e);
            } else {
                e.emit(pos, cur.pos, TokenKind::Comment);
            }
            Some((cur.pos, rs.trans))
        }
        RuleKind::Quoted => {
            let q = rs.quote_byte;
            if (rs.flags & F_TO_EOL) != 0 {
                let mut end = match find_byte(&bytes[pos + 1..], b'\n') {
                    Some(nl) => pos + 1 + nl,
                    None => n,
                };
                if (rs.flags & F_REQ_NONEMPTY_UNCLOSE) != 0 {
                    if let Some(close_idx) = find_byte(&bytes[pos + 1..end], q) {
                        end = pos + 1 + close_idx + 1;
                    } else if pos + 1 >= end {
                        return None;
                    }
                }
                e.emit(pos, end, rs.emit);
                return Some((end, rs.trans));
            }
            let multiline = (rs.flags & F_MULTILINE) != 0;
            let raw = (rs.flags & F_RAW) != 0;
            if (rs.flags & F_TRIPLE) != 0 {
                if pos + 2 >= n || bytes[pos + 1] != q || bytes[pos + 2] != q {
                    return None;
                }
                let close_seq = &bytes[pos..pos + 3];
                let end = scan_string_kind(
                    src,
                    pos,
                    pos + 3,
                    close_seq,
                    STR_MULTILINE | STR_RAW,
                    false,
                    rs.emit,
                    e,
                );
                return Some((end, rs.trans));
            }
            if (rs.flags & (F_ESCAPES | F_DOUBLED_QUOTE | F_LOOKAHEAD_COLON_PROP)) == 0 {
                let mut cur = Cursor { src, pos };
                cur.scan_quoted(q, multiline, raw);
                if rs.emit != TokenKind::Plain {
                    e.emit(pos, cur.pos, rs.emit);
                }
                return Some((cur.pos, rs.trans));
            }
            let mut kind = rs.emit;
            if (rs.flags & F_LOOKAHEAD_COLON_PROP) != 0 {
                let mut cur = Cursor { src, pos };
                cur.scan_quoted(q, multiline, raw);
                let mut k = cur.pos;
                while k < n && matches!(bytes[k], b' ' | b'\t') {
                    k += 1;
                }
                if k < n && bytes[k] == b':' {
                    kind = TokenKind::Property;
                }
            }
            let mut sflags = 0u8;
            if multiline {
                sflags |= STR_MULTILINE;
            }
            if raw {
                sflags |= STR_RAW;
            }
            if (rs.flags & F_ESCAPES) != 0 {
                sflags |= STR_ESCAPES;
            }
            let end = scan_string_kind(
                src,
                pos,
                pos + 1,
                &bytes[pos..=pos],
                sflags,
                (rs.flags & F_DOUBLED_QUOTE) != 0,
                kind,
                e,
            );
            Some((end, rs.trans))
        }
        RuleKind::Balanced => {
            if !bytes[pos..].starts_with(rs.open.as_bytes()) {
                return None;
            }
            let open_b = *rs.open.as_bytes().last().unwrap_or(&b'{');
            let mut cur = Cursor {
                src,
                pos: pos + rs.open.len(),
            };
            cur.scan_balanced(open_b, rs.close_byte, false);
            if rs.emit != TokenKind::Plain {
                e.emit(pos, cur.pos, rs.emit);
            }
            Some((cur.pos, rs.trans))
        }
        RuleKind::Prefixed => {
            let end =
                scan_prefixed_body(src, pos, rs.start_cc, rs.cont_cc, rs.close_byte, rs.flags);
            if end == 0 {
                return None;
            }
            if rs.suffix_colon_kind != TokenKind::Plain && end < n && bytes[end] == b':' {
                e.emit(pos, end + 1, rs.suffix_colon_kind);
                return Some((end + 1, rs.suffix_colon_trans));
            }
            let body = &src[pos + 1..end];
            let mut tr = rs.trans;
            let mut kind = rs.emit;
            if rs.table_idx >= 0 {
                let k = tables[rs.table_idx as usize].lookup(body);
                if k != TokenKind::Plain {
                    kind = k;
                    if let Some(wt) = lookup_word_trans(body, rs.word_trans) {
                        tr = wt;
                    }
                }
            } else if (rs.flags & F_HEX_COLOR_CHECK) != 0 && is_hex_color(body.as_bytes()) {
                kind = TokenKind::Number;
            }
            if kind != TokenKind::Plain {
                e.emit(pos, end, kind);
            }
            Some((end, tr))
        }
        RuleKind::Word => {
            let mut end = pos;
            let val_end = if (rs.flags & F_BAREWORD) != 0 {
                while end < n && !cr.stop_mask[bytes[end] as usize] {
                    end += 1;
                }
                if end == pos {
                    return None;
                }
                end
            } else if (rs.flags & F_TO_EOL) != 0 {
                let req_delim = (rs.flags & F_REQUIRE_DELIM) != 0;
                let mut found_delim = false;
                while end < n && bytes[end] != b'\n' {
                    if req_delim && cr.delim_mask[bytes[end] as usize] {
                        found_delim = true;
                        break;
                    }
                    end += 1;
                }
                if req_delim && (!found_delim || end == pos) {
                    return None;
                }
                let mut ve = end;
                if (rs.flags & F_TRIM_RIGHT) != 0 {
                    while ve > pos && matches!(bytes[ve - 1], b' ' | b'\t' | b'\r') {
                        ve -= 1;
                    }
                    if ve == pos {
                        return None;
                    }
                }
                ve
            } else {
                end += 1;
                while end < n && (BYTE_CC[bytes[end] as usize] & rs.cont_cc) != 0 {
                    end += 1;
                }
                end
            };

            if rs.suffix_colon_kind != TokenKind::Plain && end < n && bytes[end] == b':' {
                e.emit(pos, end + 1, rs.suffix_colon_kind);
                return Some((end + 1, rs.suffix_colon_trans));
            }
            if rs.lookahead_colon_kind != TokenKind::Plain {
                let mut k = end;
                while k < n && matches!(bytes[k], b' ' | b'\t') {
                    k += 1;
                }
                if k < n && bytes[k] == b':' && (k + 1 >= n || bytes[k + 1] != b':') {
                    e.emit(pos, val_end, rs.lookahead_colon_kind);
                    return Some((end, rs.trans));
                }
            }

            let w = &src[pos..val_end];
            let mut tr = rs.trans;
            if rs.table_idx >= 0 {
                let k = tables[rs.table_idx as usize].lookup(w);
                if k != TokenKind::Plain {
                    let matched = if rs.delim_bytes.is_empty() {
                        true
                    } else {
                        let mut p = end;
                        while p < n && matches!(bytes[p], b' ' | b'\t') {
                            p += 1;
                        }
                        p == n || cr.delim_mask[bytes[p] as usize]
                    };
                    if matched {
                        e.emit(pos, val_end, k);
                        if let Some(wt) = lookup_word_trans(w, rs.word_trans) {
                            tr = wt;
                        }
                        return Some((end, tr));
                    }
                }
                if (rs.flags & F_REQUIRE_TABLE_HIT) != 0 {
                    return None;
                }
            }

            if (rs.flags & F_CALL_PAREN_NO_SPACE) != 0 && end < n && bytes[end] == b'(' {
                e.emit(pos, val_end, TokenKind::Func);
                return Some((end, tr));
            }
            if (rs.flags & F_CALL_PAREN_SPACES) != 0 && has_call_paren(src, end) {
                e.emit(pos, val_end, TokenKind::Func);
                return Some((end, tr));
            }

            if (rs.flags & F_STRICT_NUM) != 0 {
                if looks_like_number(w.as_bytes()) {
                    e.emit(pos, val_end, TokenKind::Number);
                } else if rs.fallback_kind != TokenKind::Plain {
                    e.emit(pos, end, rs.fallback_kind);
                }
            } else if rs.fallback_kind != TokenKind::Plain {
                e.emit(pos, val_end, rs.fallback_kind);
            }
            Some((end, tr))
        }
        RuleKind::Number => {
            let mut end = pos;
            match rs.num_style {
                NumStyle::Standard => {
                    end = scan_number(src, pos);
                    if !rs.units.is_empty() {
                        if cr.unit_single_pct && end < n && bytes[end] == b'%' {
                            end += 1;
                        } else {
                            for &u in rs.units {
                                if bytes[end..].starts_with(u.as_bytes())
                                    && (end + u.len() >= n
                                        || !is_hyphen_ident_cont(bytes[end + u.len()]))
                                {
                                    end += u.len();
                                    break;
                                }
                            }
                        }
                    }
                }
                NumStyle::SimpleFloat => end = scan_tex_digits(bytes, pos),
                NumStyle::TomlNum => {
                    end = scan_toml_number(bytes, pos, (rs.flags & F_SIGNED) != 0)?;
                }
                NumStyle::JsonNum => {
                    if bytes[end] == b'-' {
                        end += 1;
                    }
                    while end < n && is_hex_or_num_byte(bytes[end]) {
                        end += 1;
                    }
                    let kind = if end > pos + 1 || is_digit(bytes[pos]) {
                        TokenKind::Number
                    } else {
                        TokenKind::Operator
                    };
                    e.emit(pos, end, kind);
                    return Some((end, rs.trans));
                }
                NumStyle::CssNum => {
                    if bytes[end] == b'.' {
                        if end + 1 >= n || !is_digit(bytes[end + 1]) {
                            return None;
                        }
                        end += 1;
                    }
                    while end < n && (is_digit(bytes[end]) || bytes[end] == b'.') {
                        end += 1;
                    }
                    while end < n && (bytes[end].is_ascii_lowercase() || bytes[end] == b'%') {
                        end += 1;
                    }
                }
                NumStyle::AsmDollarNum => {
                    if pos + 1 < n && is_digit(bytes[pos + 1]) {
                        end = scan_number(src, pos + 1);
                    } else if pos + 1 < n && bytes[pos + 1].is_ascii_hexdigit() {
                        end = pos + 2;
                        while end < n && bytes[end].is_ascii_hexdigit() {
                            end += 1;
                        }
                    } else {
                        return None;
                    }
                }
            }
            e.emit(pos, end, TokenKind::Number);
            Some((end, rs.trans))
        }
        RuleKind::SpanToEol => {
            if !bytes[pos..].starts_with(rs.open.as_bytes()) {
                return None;
            }
            let mut j = pos + rs.open.len();
            if (rs.flags & F_REPEAT_PREFIX) != 0 && rs.open.len() == 1 {
                let b = rs.open.as_bytes()[0];
                while j < n && bytes[j] == b {
                    j += 1;
                }
            }
            if (rs.flags & F_REQUIRE_SPACE_AFTER) != 0
                && (j >= n || !matches!(bytes[j], b' ' | b'\t'))
            {
                return None;
            }
            let mut end = j;
            while end < n && bytes[end] != b'\n' && !cr.stop_mask[bytes[end] as usize] {
                end += 1;
            }
            if (rs.flags & F_TRIM_RIGHT) != 0 {
                while end > pos && matches!(bytes[end - 1], b' ' | b'\t') {
                    end -= 1;
                }
            }
            e.emit(pos, end, rs.emit);
            Some((end, rs.trans))
        }
    }
}

fn scan_modal(src: &str, cm: &CompiledModal, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if n == 0 {
        return;
    }
    let mut stack = [0u8; 32];
    let mut sp = 0usize;
    let mut mode = 0u8;
    let mut i = 0usize;
    let mut line_start = true;

    while i < n && !e.stopped() {
        let ch = bytes[i];
        let m = &cm.modes[mode as usize];
        let mut mask = m.dispatch[ch as usize];
        let mut matched = false;
        while mask != 0 {
            let r_idx = mask.trailing_zeros() as usize;
            mask &= mask - 1;
            if let Some((next, tr)) = exec_rule(
                src,
                i,
                line_start,
                &cm.rules[m.rule_idx[r_idx] as usize],
                &cm.tables,
                e,
            ) {
                line_start = next > i && bytes[next - 1] == b'\n';
                mode = apply_trans(mode, &mut stack, &mut sp, tr);
                i = next;
                matched = true;
                break;
            }
        }
        if matched {
            continue;
        }
        if m.spec.default_trans.op == TransOp::PopReconsume && sp > 0 {
            sp -= 1;
            mode = stack[sp];
            continue;
        }
        if ch == b'\n' {
            i += 1;
            line_start = true;
            mode = apply_trans(mode, &mut stack, &mut sp, m.spec.newline_trans);
            continue;
        }
        if m.spec.skip_spaces && matches!(ch, b' ' | b'\t' | b'\r') {
            i += 1;
            continue;
        }
        if m.spec.default_kind != TokenKind::Plain {
            e.emit(i, i + 1, m.spec.default_kind);
        }
        i += 1;
        line_start = false;
    }
}

pub fn build_modal_grammar(spec: &'static ModalSpec) -> Grammar {
    let cm = compile_modal(spec);
    Grammar::new(spec.name, spec.aliases, move |src, e| {
        scan_modal(src, &cm, e);
    })
}
