#![allow(dead_code)]

use super::shared::{
    STR_ESCAPES, STR_MULTILINE, STR_RAW, is_hex_or_num_byte, is_hyphen_ident_cont,
    looks_like_number, next_rune_end, scan_string_kind,
};
use crate::cursor::{
    Cursor, emit_comment_with_todo, find_byte, has_call_paren, is_digit, is_ident_cont,
    is_ident_start, scan_number,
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

impl ModalTrans {
    pub const STAY: Self = Self {
        op: TransOp::Stay,
        mode: 0,
        ret_mode: 0xff,
    };
}

#[derive(Clone, Copy)]
pub struct WordTrans {
    pub word: &'static str,
    pub trans: ModalTrans,
}

#[derive(Clone, Copy, PartialEq, Eq)]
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

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum BodyClass {
    Ident,
    HyphenIdent,
    CssDotIdent,
    AsciiAlpha,
    AsciiAlnum,
    PsVar,
    PsVarIdent,
    DotIdent,
    NonSpace,
    NextRune,
    BatPercent,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum WordClass {
    Ident,
    HyphenIdent,
    CssIdent,
    Bareword,
    TomlKey,
    ToEol,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum PrevNot {
    None,
    IdentCont,
    HyphenIdentCont,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum NumStyle {
    Standard,
    SimpleFloat,
    TomlNum,
    TomlSignedNum,
    JsonNum,
    CssNum,
    AsmDollarNum,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum WordFallback {
    None,
    Emit,
    StrictNumber,
    StrictNumberOrString,
}

pub struct WordTableSpec {
    pub fold_case: bool,
    pub groups: &'static [(TokenKind, &'static str)],
}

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
    pub word_class: WordClass,
    pub body_class: BodyClass,
    pub prev_not: PrevNot,
    pub num_style: NumStyle,
    pub fallback: WordFallback,
    pub quote_byte: u8,
    pub close_byte: u8,
    pub at_line_start: bool,
    pub line_start_or_space: bool,
    pub require_space_or_eof: bool,
    pub prev_boundary: bool,
    pub case_insensitive: bool,
    pub emit_todo: bool,
    pub nested: bool,
    pub multiline: bool,
    pub raw: bool,
    pub escapes: bool,
    pub emit_escapes: bool,
    pub doubled_quote: bool,
    pub triple: bool,
    pub to_eol: bool,
    pub req_non_empty_unclose: bool,
    pub lookahead_colon_prop: bool,
    pub handle_quotes: bool,
    pub hex_color_check: bool,
    pub require_delim: bool,
    pub require_table_hit: bool,
    pub trim_right: bool,
    pub suffix_colon_consume: bool,
    pub call_paren_no_space: bool,
    pub call_paren_spaces: bool,
    pub repeat_prefix: bool,
    pub require_space_after: bool,
}

impl ModalRuleSpec {
    pub const DEFAULT: Self = Self {
        kind: RuleKind::Lit,
        lits: &[],
        open: "",
        close: "",
        delim_bytes: b"",
        boundary_bytes: b"",
        stop_bytes: b"",
        units: &[],
        emit: TokenKind::Plain,
        fallback_kind: TokenKind::Plain,
        lookahead_colon_kind: TokenKind::Plain,
        suffix_colon_kind: TokenKind::Plain,
        trans: ModalTrans::STAY,
        suffix_colon_trans: ModalTrans::STAY,
        word_trans: &[],
        table_idx: -1,
        word_class: WordClass::Ident,
        body_class: BodyClass::Ident,
        prev_not: PrevNot::None,
        num_style: NumStyle::Standard,
        fallback: WordFallback::None,
        quote_byte: 0,
        close_byte: 0,
        at_line_start: false,
        line_start_or_space: false,
        require_space_or_eof: false,
        prev_boundary: false,
        case_insensitive: false,
        emit_todo: false,
        nested: false,
        multiline: false,
        raw: false,
        escapes: false,
        emit_escapes: false,
        doubled_quote: false,
        triple: false,
        to_eol: false,
        req_non_empty_unclose: false,
        lookahead_colon_prop: false,
        handle_quotes: false,
        hex_color_check: false,
        require_delim: false,
        require_table_hit: false,
        trim_right: false,
        suffix_colon_consume: false,
        call_paren_no_space: false,
        call_paren_spaces: false,
        repeat_prefix: false,
        require_space_after: false,
    };
}

pub struct ModalModeSpec {
    pub default_kind: TokenKind,
    pub skip_spaces: bool,
    pub newline_trans: ModalTrans,
    pub default_trans: ModalTrans,
    pub rules: &'static [ModalRuleSpec],
}

impl ModalModeSpec {
    pub const DEFAULT: Self = Self {
        default_kind: TokenKind::Plain,
        skip_spaces: false,
        newline_trans: ModalTrans::STAY,
        default_trans: ModalTrans::STAY,
        rules: &[],
    };
}

pub struct ModalSpec {
    pub name: &'static str,
    pub aliases: &'static [&'static str],
    pub tables: &'static [WordTableSpec],
    pub modes: &'static [ModalModeSpec],
}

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
    rules: Vec<CompiledRule>,
}

struct CompiledModal {
    tables: Vec<WordTable>,
    modes: Vec<CompiledMode>,
}

fn make_byte_mask(bytes: &[u8]) -> [bool; 256] {
    let mut m = [false; 256];
    for &b in bytes {
        m[b as usize] = true;
    }
    m
}

fn set_lit_lead(m: &mut [u32; 256], bit: u32, first: u8, fold: bool) {
    if fold && first.is_ascii_alphabetic() {
        m[(first | 32) as usize] |= bit;
        m[(first & !32) as usize] |= bit;
    } else {
        m[first as usize] |= bit;
    }
}

fn compile_modal(spec: &'static ModalSpec) -> CompiledModal {
    let tables: Vec<WordTable> = spec
        .tables
        .iter()
        .map(|ts| {
            let groups: Vec<WordGroup<'static>> = ts
                .groups
                .iter()
                .map(|&(kind, words)| WordGroup { kind, words })
                .collect();
            WordTable::new(ts.fold_case, &groups)
        })
        .collect();

    let mut modes = Vec::with_capacity(spec.modes.len());
    for ms in spec.modes {
        let mut dispatch = [0u32; 256];
        let mut rules = Vec::with_capacity(ms.rules.len());
        for (ri, rs) in ms.rules.iter().enumerate() {
            let boundary_mask = make_byte_mask(rs.boundary_bytes);
            let delim_mask = make_byte_mask(rs.delim_bytes);
            let stop_mask = make_byte_mask(rs.stop_bytes);
            let unit_single_pct = rs.units.contains(&"%");
            let bit = 1u32 << ri;

            match rs.kind {
                RuleKind::Lit | RuleKind::CommentEol => {
                    for &lit in rs.lits {
                        if let Some(&first) = lit.as_bytes().first() {
                            set_lit_lead(&mut dispatch, bit, first, rs.case_insensitive);
                        }
                    }
                    if rs.kind == RuleKind::Lit && rs.lits.is_empty() {
                        for d in &mut dispatch {
                            *d |= bit;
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
                RuleKind::Word => match rs.word_class {
                    WordClass::Ident | WordClass::HyphenIdent => {
                        for b in 0..=255u8 {
                            if is_ident_start(b) {
                                dispatch[b as usize] |= bit;
                            }
                        }
                    }
                    WordClass::CssIdent => {
                        for b in 0..=255u8 {
                            if is_ident_start(b) || b == b'-' {
                                dispatch[b as usize] |= bit;
                            }
                        }
                    }
                    WordClass::TomlKey => {
                        for b in 0..=255u8 {
                            if is_ident_start(b) || is_digit(b) {
                                dispatch[b as usize] |= bit;
                            }
                        }
                    }
                    WordClass::Bareword | WordClass::ToEol => {
                        for b in 0..=255u8 {
                            if !stop_mask[b as usize] {
                                dispatch[b as usize] |= bit;
                            }
                        }
                    }
                },
                RuleKind::Number => {
                    for b in b'0'..=b'9' {
                        dispatch[b as usize] |= bit;
                    }
                    match rs.num_style {
                        NumStyle::TomlSignedNum => {
                            dispatch[b'+' as usize] |= bit;
                            dispatch[b'-' as usize] |= bit;
                        }
                        NumStyle::JsonNum => dispatch[b'-' as usize] |= bit,
                        NumStyle::CssNum => dispatch[b'.' as usize] |= bit,
                        NumStyle::AsmDollarNum => dispatch[b'$' as usize] |= bit,
                        _ => {}
                    }
                }
            }

            rules.push(CompiledRule {
                spec: rs,
                boundary_mask,
                delim_mask,
                stop_mask,
                unit_single_pct,
            });
        }
        modes.push(CompiledMode {
            spec: ms,
            dispatch,
            rules,
        });
    }

    CompiledModal { tables, modes }
}

const fn is_word_space(c: u8) -> bool {
    matches!(c, b' ' | b'\t' | b'\r' | b'\n')
}

const fn is_ps_var_cont(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'_' || c == b':'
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

fn scan_prefixed_body(src: &str, pos: usize, bc: BodyClass, close_byte: u8) -> usize {
    let bytes = src.as_bytes();
    let n = bytes.len();
    match bc {
        BodyClass::NextRune => {
            if pos + 1 < n {
                next_rune_end(src, pos + 1)
            } else {
                0
            }
        }
        BodyClass::BatPercent => {
            if pos + 2 < n && bytes[pos + 1] == b'%' && bytes[pos + 2].is_ascii_alphabetic() {
                pos + 3
            } else if pos + 2 < n
                && bytes[pos + 1] == b'~'
                && bytes[pos + 2].is_ascii_alphanumeric()
            {
                let mut end = pos + 3;
                while end < n && bytes[end].is_ascii_alphanumeric() {
                    end += 1;
                }
                end
            } else if pos + 1 < n && (is_digit(bytes[pos + 1]) || bytes[pos + 1] == b'*') {
                pos + 2
            } else if pos + 1 < n && is_ident_start(bytes[pos + 1]) {
                let mut end = pos + 2;
                while end < n && is_ident_cont(bytes[end]) {
                    end += 1;
                }
                if end < n && bytes[end] == b'%' {
                    end + 1
                } else {
                    0
                }
            } else {
                0
            }
        }
        BodyClass::Ident => {
            if pos + 1 >= n || !is_ident_start(bytes[pos + 1]) {
                return 0;
            }
            let mut end = pos + 2;
            while end < n && is_ident_cont(bytes[end]) {
                end += 1;
            }
            match_close_byte(bytes, end, close_byte)
        }
        BodyClass::HyphenIdent => {
            if pos + 1 >= n || !is_ident_start(bytes[pos + 1]) {
                return 0;
            }
            let mut end = pos + 2;
            while end < n && is_hyphen_ident_cont(bytes[end]) {
                end += 1;
            }
            match_close_byte(bytes, end, close_byte)
        }
        BodyClass::CssDotIdent => {
            if pos + 1 >= n || (!is_ident_start(bytes[pos + 1]) && bytes[pos + 1] != b'-') {
                return 0;
            }
            let mut end = pos + 2;
            while end < n && is_hyphen_ident_cont(bytes[end]) {
                end += 1;
            }
            end
        }
        BodyClass::AsciiAlpha => {
            if pos + 1 >= n || !bytes[pos + 1].is_ascii_alphabetic() {
                return 0;
            }
            let mut end = pos + 2;
            while end < n && bytes[end].is_ascii_alphabetic() {
                end += 1;
            }
            end
        }
        BodyClass::AsciiAlnum => {
            if pos + 1 >= n || !bytes[pos + 1].is_ascii_alphanumeric() {
                return 0;
            }
            let mut end = pos + 2;
            while end < n && bytes[end].is_ascii_alphanumeric() {
                end += 1;
            }
            end
        }
        BodyClass::PsVar => {
            if pos + 1 >= n || !is_ps_var_cont(bytes[pos + 1]) {
                return 0;
            }
            let mut end = pos + 2;
            while end < n && is_ps_var_cont(bytes[end]) {
                end += 1;
            }
            end
        }
        BodyClass::PsVarIdent => {
            if pos + 1 >= n || !is_ident_start(bytes[pos + 1]) {
                return 0;
            }
            let mut end = pos + 2;
            while end < n && is_ps_var_cont(bytes[end]) {
                end += 1;
            }
            end
        }
        BodyClass::DotIdent => {
            if pos + 1 >= n || !is_ident_start(bytes[pos + 1]) {
                return 0;
            }
            let mut end = pos + 2;
            while end < n && (is_ident_cont(bytes[end]) || bytes[end] == b'.') {
                end += 1;
            }
            end
        }
        BodyClass::NonSpace => {
            if pos + 1 >= n || is_word_space(bytes[pos + 1]) {
                return 0;
            }
            let mut end = pos + 2;
            while end < n && !is_word_space(bytes[end]) {
                end += 1;
            }
            end
        }
    }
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
    list.iter()
        .find(|wt| w.eq_ignore_ascii_case(wt.word))
        .map(|wt| wt.trans)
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

fn scan_toml_number(bytes: &[u8], pos: usize, signed: bool) -> Option<usize> {
    let n = bytes.len();
    if signed {
        if pos + 1 >= n || !is_digit(bytes[pos + 1]) {
            return None;
        }
        let mut i = pos + 2;
        while i < n && (is_digit(bytes[i]) || matches!(bytes[i], b'.' | b'_' | b'e' | b'E')) {
            i += 1;
        }
        return Some(i);
    }
    let mut i = pos;
    while i < n
        && (bytes[i].is_ascii_hexdigit()
            || matches!(
                bytes[i],
                b'.' | b'_' | b'-' | b':' | b'T' | b'Z' | b'+' | b'x' | b'o' | b'b'
            ))
    {
        i += 1;
    }
    Some(i)
}

fn exec_rule(
    src: &str,
    pos: usize,
    line_start: bool,
    cr: &CompiledRule,
    tables: &[WordTable],
    e: &mut Emitter<'_>,
) -> Option<(usize, ModalTrans)> {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let rs = cr.spec;

    if rs.at_line_start && !line_start {
        return None;
    }
    if rs.line_start_or_space && !line_start && pos + 1 < n && !is_word_space(bytes[pos + 1]) {
        return None;
    }
    if rs.prev_boundary && pos > 0 && !cr.boundary_mask[bytes[pos - 1] as usize] {
        return None;
    }
    match rs.prev_not {
        PrevNot::None => {}
        PrevNot::IdentCont => {
            if pos > 0 && is_ident_cont(bytes[pos - 1]) {
                return None;
            }
        }
        PrevNot::HyphenIdentCont => {
            if pos > 0 && is_hyphen_ident_cont(bytes[pos - 1]) {
                return None;
            }
        }
    }

    match rs.kind {
        RuleKind::Lit => {
            for &lit in rs.lits {
                let pat = lit.as_bytes();
                if match_prefix(bytes, pos, pat, rs.case_insensitive) {
                    let end = pos + pat.len();
                    if rs.emit != TokenKind::Plain {
                        e.emit(pos, end, rs.emit);
                    }
                    return Some((end, rs.trans));
                }
            }
            None
        }
        RuleKind::CommentEol => {
            for &lit in rs.lits {
                let pat = lit.as_bytes();
                if match_prefix(bytes, pos, pat, rs.case_insensitive) {
                    let after = pos + pat.len();
                    if rs.require_space_or_eof && after < n && !is_word_space(bytes[after]) {
                        continue;
                    }
                    let end = match find_byte(&bytes[after..], b'\n') {
                        Some(nl) => after + nl,
                        None => n,
                    };
                    if rs.emit_todo {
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
            if rs.nested {
                cur.scan_nested_comment(rs.open, rs.close);
            } else {
                cur.scan_until(rs.close);
            }
            if rs.emit_todo {
                emit_comment_with_todo(src, pos, cur.pos, e);
            } else {
                e.emit(pos, cur.pos, TokenKind::Comment);
            }
            Some((cur.pos, rs.trans))
        }
        RuleKind::Quoted => {
            let q = rs.quote_byte;
            if rs.to_eol {
                let mut end = match find_byte(&bytes[pos + 1..], b'\n') {
                    Some(nl) => pos + 1 + nl,
                    None => n,
                };
                if rs.req_non_empty_unclose {
                    if let Some(close_idx) = find_byte(&bytes[pos + 1..end], q) {
                        end = pos + 1 + close_idx + 1;
                    } else if pos + 1 >= end {
                        return None;
                    }
                }
                e.emit(pos, end, rs.emit);
                return Some((end, rs.trans));
            }
            if rs.triple {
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
            if !rs.emit_escapes && !rs.doubled_quote && !rs.lookahead_colon_prop {
                let mut cur = Cursor { src, pos };
                cur.scan_quoted(q, rs.multiline, rs.raw);
                if rs.emit != TokenKind::Plain {
                    e.emit(pos, cur.pos, rs.emit);
                }
                return Some((cur.pos, rs.trans));
            }
            let mut kind = rs.emit;
            if rs.lookahead_colon_prop {
                let mut cur = Cursor { src, pos };
                cur.scan_quoted(q, rs.multiline, rs.raw);
                let mut k = cur.pos;
                while k < n && matches!(bytes[k], b' ' | b'\t') {
                    k += 1;
                }
                if k < n && bytes[k] == b':' {
                    kind = TokenKind::Property;
                }
            }
            let mut flags = 0u8;
            if rs.multiline {
                flags |= STR_MULTILINE;
            }
            if rs.raw {
                flags |= STR_RAW;
            }
            if rs.escapes {
                flags |= STR_ESCAPES;
            }
            let end = scan_string_kind(
                src,
                pos,
                pos + 1,
                &bytes[pos..=pos],
                flags,
                rs.doubled_quote,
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
            cur.scan_balanced(open_b, rs.close_byte, rs.handle_quotes);
            if rs.emit != TokenKind::Plain {
                e.emit(pos, cur.pos, rs.emit);
            }
            Some((cur.pos, rs.trans))
        }
        RuleKind::Prefixed => {
            let end = scan_prefixed_body(src, pos, rs.body_class, rs.close_byte);
            if end == 0 {
                return None;
            }
            if rs.suffix_colon_consume && end < n && bytes[end] == b':' {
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
            } else if rs.hex_color_check && is_hex_color(body.as_bytes()) {
                kind = TokenKind::Number;
            }
            if kind != TokenKind::Plain {
                e.emit(pos, end, kind);
            }
            Some((end, tr))
        }
        RuleKind::Word => {
            let mut end = pos;
            let val_end = match rs.word_class {
                WordClass::Ident => {
                    end += 1;
                    while end < n && is_ident_cont(bytes[end]) {
                        end += 1;
                    }
                    end
                }
                WordClass::HyphenIdent | WordClass::CssIdent => {
                    end += 1;
                    while end < n && is_hyphen_ident_cont(bytes[end]) {
                        end += 1;
                    }
                    end
                }
                WordClass::TomlKey => {
                    end += 1;
                    while end < n && (is_ident_cont(bytes[end]) || bytes[end] == b'-') {
                        end += 1;
                    }
                    end
                }
                WordClass::Bareword => {
                    while end < n && !cr.stop_mask[bytes[end] as usize] {
                        end += 1;
                    }
                    if end == pos {
                        return None;
                    }
                    end
                }
                WordClass::ToEol => {
                    let mut found_delim = false;
                    while end < n && bytes[end] != b'\n' {
                        if rs.require_delim && cr.delim_mask[bytes[end] as usize] {
                            found_delim = true;
                            break;
                        }
                        end += 1;
                    }
                    if rs.require_delim && (!found_delim || end == pos) {
                        return None;
                    }
                    let mut ve = end;
                    if rs.trim_right {
                        while ve > pos && matches!(bytes[ve - 1], b' ' | b'\t' | b'\r') {
                            ve -= 1;
                        }
                        if ve == pos {
                            return None;
                        }
                    }
                    ve
                }
            };

            if rs.suffix_colon_consume && end < n && bytes[end] == b':' {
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
                if rs.require_table_hit {
                    return None;
                }
            }

            if rs.call_paren_no_space && end < n && bytes[end] == b'(' {
                e.emit(pos, val_end, TokenKind::Func);
                return Some((end, tr));
            }
            if rs.call_paren_spaces && has_call_paren(src, end) {
                e.emit(pos, val_end, TokenKind::Func);
                return Some((end, tr));
            }

            match rs.fallback {
                WordFallback::None => {}
                WordFallback::Emit => {
                    if rs.fallback_kind != TokenKind::Plain {
                        e.emit(pos, val_end, rs.fallback_kind);
                    }
                }
                WordFallback::StrictNumber => {
                    if looks_like_number(w.as_bytes()) {
                        e.emit(pos, val_end, TokenKind::Number);
                    }
                }
                WordFallback::StrictNumberOrString => {
                    let kind = if looks_like_number(w.as_bytes()) {
                        TokenKind::Number
                    } else {
                        TokenKind::String
                    };
                    let emit_end = if kind == TokenKind::Number {
                        val_end
                    } else {
                        end
                    };
                    e.emit(pos, emit_end, kind);
                }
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
                NumStyle::TomlNum => end = scan_toml_number(bytes, pos, false)?,
                NumStyle::TomlSignedNum => end = scan_toml_number(bytes, pos, true)?,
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
            if rs.repeat_prefix && rs.open.len() == 1 {
                let b = rs.open.as_bytes()[0];
                while j < n && bytes[j] == b {
                    j += 1;
                }
            }
            if rs.require_space_after && (j >= n || !matches!(bytes[j], b' ' | b'\t')) {
                return None;
            }
            let mut end = j;
            while end < n && bytes[end] != b'\n' && !cr.stop_mask[bytes[end] as usize] {
                end += 1;
            }
            if rs.trim_right {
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
            if let Some((next, tr)) = exec_rule(src, i, line_start, &m.rules[r_idx], &cm.tables, e)
            {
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
