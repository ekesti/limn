use super::shared::{STR_ESCAPES, STR_MULTILINE, STR_RAW, build_word_table, scan_string_delim};
use crate::cursor::{
    Cursor, emit_comment_with_todo, find_byte, has_call_paren, is_digit, is_ident_cont,
    is_ident_start, scan_escape, scan_number,
};
use crate::{Emitter, TokenKind, WordGroup, WordTable};

#[allow(dead_code)]
#[derive(Copy, Clone, PartialEq, Eq)]
pub enum Interpolation {
    DollarBrace,
    HashBrace,
    BackslashParen,
}

pub trait CodeSpec: CustomScanner + 'static {
    const NAME: &'static str;
    const ALIASES: &'static [&'static str] = &[];
    const KEYWORDS: &'static str = "";
    const TYPES: &'static str = "";
    const CONSTANTS: &'static str = "";
    const TYPE_AFTER_KEYWORDS: &'static str = "";
    const CASE_INSENSITIVE: bool = false;

    const LINE_COMMENTS: &'static [&'static str] = &[];
    const BLOCK_COMMENT: Option<(&'static str, &'static str)> = None;
    const NESTED_BLOCK_COMMENTS: bool = false;
    const QUOTES: &'static str = "";
    const MULTILINE_QUOTES: &'static str = "";
    const RAW_QUOTES: &'static str = "";
    const TRIPLE_QUOTES: bool = false;
    const STRING_ESCAPES: bool = false;
    const INTERPOLATION: Option<(Interpolation, &'static str)> = None;
    const TYPE_AFTER_ARROW: bool = false;
    const BANG_MACROS: bool = false;
    const IDENT_START_EXTRA: &'static str = "";
    const IDENT_CONT_EXTRA: &'static str = "";
    const PREFIX_IDENT_BYTES: &'static [u8] = b"";
    const PREFIX_IDENT_CONT: &'static [u8] = b"";
}

pub trait CustomScanner: 'static {
    const LEAD_BYTES: &'static [u8] = b"";

    #[inline]
    fn scan(_src: &str, _pos: usize, _line_start: bool, _e: &mut Emitter<'_>) -> Option<usize> {
        None
    }
}

const fn contains_byte(slice: &[u8], b: u8) -> bool {
    let mut i = 0;
    while i < slice.len() {
        if slice[i] == b {
            return true;
        }
        i += 1;
    }
    false
}

const CC_OTHER: u8 = 0;
const CC_SPACE: u8 = 1;
const CC_IDENT: u8 = 2;
const CC_DIGIT: u8 = 3;
const CC_PUNCT: u8 = 4;
const CC_OPER: u8 = 5;
const CC_QUOTE: u8 = 6;
const CC_DOT: u8 = 7;
const CC_RULE: u8 = 8;

struct SpecTables<S: CodeSpec>(core::marker::PhantomData<S>);

impl<S: CodeSpec> SpecTables<S> {
    const HAS_TYPE_AFTER_KEYWORDS: bool = !S::TYPE_AFTER_KEYWORDS.is_empty();

    const IDENT_START: [bool; 256] = {
        let mut t = [false; 256];
        let extra = S::IDENT_START_EXTRA.as_bytes();
        let mut b = 0usize;
        while b < 256 {
            let ch = b as u8;
            if is_ident_start(ch) || contains_byte(extra, ch) {
                t[b] = true;
            }
            b += 1;
        }
        t
    };

    const IDENT_CONT: [bool; 256] = {
        let mut t = [false; 256];
        let start_extra = S::IDENT_START_EXTRA.as_bytes();
        let cont_extra = S::IDENT_CONT_EXTRA.as_bytes();
        let mut b = 0usize;
        while b < 256 {
            let ch = b as u8;
            if is_ident_cont(ch) || contains_byte(start_extra, ch) || contains_byte(cont_extra, ch)
            {
                t[b] = true;
            }
            b += 1;
        }
        t
    };

    const IS_QUOTE: [bool; 256] = {
        let mut t = [false; 256];
        let quotes = S::QUOTES.as_bytes();
        let mut i = 0;
        while i < quotes.len() {
            t[quotes[i] as usize] = true;
            i += 1;
        }
        t
    };

    const IS_MULTI: [bool; 256] = {
        let mut t = [false; 256];
        let quotes = S::MULTILINE_QUOTES.as_bytes();
        let mut i = 0;
        while i < quotes.len() {
            t[quotes[i] as usize] = true;
            i += 1;
        }
        t
    };

    const IS_RAW: [bool; 256] = {
        let mut t = [false; 256];
        let quotes = S::RAW_QUOTES.as_bytes();
        let mut i = 0;
        while i < quotes.len() {
            t[quotes[i] as usize] = true;
            i += 1;
        }
        t
    };

    const IS_INTERP: [bool; 256] = {
        let mut t = [false; 256];
        if let Some((_, iq)) = S::INTERPOLATION {
            let bytes = iq.as_bytes();
            let mut i = 0;
            while i < bytes.len() {
                let q = bytes[i] as usize;
                if Self::IS_QUOTE[q] && !Self::IS_RAW[q] {
                    t[q] = true;
                }
                i += 1;
            }
        }
        t
    };

    const HAS_CUSTOM: bool = !S::LEAD_BYTES.is_empty();

    const IS_CUSTOM_BYTE: [bool; 256] = {
        let mut t = [false; 256];
        let mut i = 0;
        while i < S::LEAD_BYTES.len() {
            t[S::LEAD_BYTES[i] as usize] = true;
            i += 1;
        }
        t
    };

    const HAS_PREFIX_IDENT: bool = !S::PREFIX_IDENT_BYTES.is_empty();

    const IS_PREFIX_IDENT_BYTE: [bool; 256] = {
        let mut t = [false; 256];
        let mut i = 0;
        while i < S::PREFIX_IDENT_BYTES.len() {
            t[S::PREFIX_IDENT_BYTES[i] as usize] = true;
            i += 1;
        }
        t
    };

    const IS_LINE_COMMENT_BYTE: [bool; 256] = {
        let mut t = [false; 256];
        let mut lc = 0;
        while lc < S::LINE_COMMENTS.len() {
            let bytes = S::LINE_COMMENTS[lc].as_bytes();
            if !bytes.is_empty() {
                t[bytes[0] as usize] = true;
            }
            lc += 1;
        }
        t
    };

    const IS_BLOCK_COMMENT_BYTE: [bool; 256] = {
        let mut t = [false; 256];
        if let Some((open, _)) = S::BLOCK_COMMENT {
            let bytes = open.as_bytes();
            if !bytes.is_empty() {
                t[bytes[0] as usize] = true;
            }
        }
        t
    };

    const IS_PUNCT: [bool; 256] = {
        let mut t = [false; 256];
        let punct = b"{}()[].,;:";
        let mut i = 0;
        while i < punct.len() {
            t[punct[i] as usize] = true;
            i += 1;
        }
        t
    };

    const IS_OPER: [bool; 256] = {
        let mut t = [false; 256];
        let oper = b"+-*/%&|^~!=<>?";
        let mut i = 0;
        while i < oper.len() {
            t[oper[i] as usize] = true;
            i += 1;
        }
        t
    };

    const DISPATCH: [u8; 256] = {
        let mut t = [CC_OTHER; 256];
        let mut b = 0;
        while b < 256 {
            if Self::IDENT_START[b] {
                t[b] = CC_IDENT;
            } else if is_digit(b as u8) {
                t[b] = CC_DIGIT;
            } else if Self::IS_PUNCT[b] {
                t[b] = CC_PUNCT;
            } else if Self::IS_OPER[b] {
                t[b] = CC_OPER;
            }
            b += 1;
        }
        t[b' ' as usize] = CC_SPACE;
        t[b'\t' as usize] = CC_SPACE;
        t[b'\n' as usize] = CC_SPACE;
        t[b'\r' as usize] = CC_SPACE;

        let mut is_rule = [false; 256];
        let mut i = 0;
        while i < S::LEAD_BYTES.len() {
            is_rule[S::LEAD_BYTES[i] as usize] = true;
            i += 1;
        }
        let mut p = 0;
        while p < S::PREFIX_IDENT_BYTES.len() {
            is_rule[S::PREFIX_IDENT_BYTES[p] as usize] = true;
            p += 1;
        }
        let quotes = S::QUOTES.as_bytes();
        let mut q = 0;
        while q < quotes.len() {
            is_rule[quotes[q] as usize] = true;
            q += 1;
        }
        if S::TYPE_AFTER_ARROW {
            is_rule[b'-' as usize] = true;
        }
        is_rule[b'.' as usize] = true;

        let mut b = 0;
        while b < 256 {
            if Self::IS_LINE_COMMENT_BYTE[b] || Self::IS_BLOCK_COMMENT_BYTE[b] {
                is_rule[b] = true;
            }
            if is_rule[b] {
                let conflict = Self::IS_CUSTOM_BYTE[b]
                    || Self::IS_PREFIX_IDENT_BYTE[b]
                    || Self::IS_LINE_COMMENT_BYTE[b]
                    || Self::IS_BLOCK_COMMENT_BYTE[b];
                if Self::IS_QUOTE[b]
                    && !conflict
                    && b != b'.' as usize
                    && !(S::TYPE_AFTER_ARROW && b == b'-' as usize)
                {
                    t[b] = CC_QUOTE;
                } else if b == b'.' as usize && !conflict && !Self::IS_QUOTE[b] {
                    t[b] = CC_DOT;
                } else {
                    t[b] = CC_RULE;
                }
            }
            b += 1;
        }
        t
    };
}

pub fn build_code_grammar<S: CodeSpec>() -> crate::Grammar {
    let words = build_word_table(S::KEYWORDS, S::TYPES, S::CONSTANTS, S::CASE_INSENSITIVE);
    let type_after = (!S::TYPE_AFTER_KEYWORDS.is_empty()).then(|| {
        WordTable::new(
            S::CASE_INSENSITIVE,
            &[WordGroup {
                kind: TokenKind::Keyword,
                words: S::TYPE_AFTER_KEYWORDS,
            }],
        )
    });
    crate::Grammar::new(S::NAME, S::ALIASES, move |src, e| {
        scan_code::<S>(src, &words, type_after.as_ref(), e);
    })
}

#[inline]
pub fn try_prefix_ident(
    src: &str,
    pos: usize,
    extra: &[u8],
    kind: TokenKind,
    e: &mut Emitter<'_>,
) -> Option<usize> {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if pos + 1 >= n || !is_ident_start(bytes[pos + 1]) {
        return None;
    }
    let mut end = pos + 2;
    if extra.is_empty() {
        while end < n && is_ident_cont(bytes[end]) {
            end += 1;
        }
    } else {
        while end < n && (is_ident_cont(bytes[end]) || extra.contains(&bytes[end])) {
            end += 1;
        }
    }
    e.emit(pos, end, kind);
    Some(end)
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum CodeMode {
    Root,
    AfterDot,
    TypeExpect,
    InterpExpr,
    InterpNested,
    InterpStr {
        quote: u8,
        triple: bool,
        multiline: bool,
    },
}

#[inline]
#[allow(clippy::too_many_arguments)]
fn scan_quote<S: CodeSpec>(
    src: &str,
    bytes: &[u8],
    i: &mut usize,
    ch: u8,
    line_start: &mut bool,
    mode: &mut CodeMode,
    stack: &mut [CodeMode; 32],
    sp: &mut usize,
    e: &mut Emitter<'_>,
) {
    let n = bytes.len();
    if S::TRIPLE_QUOTES && *i + 2 < n && bytes[*i + 1] == ch && bytes[*i + 2] == ch {
        if SpecTables::<S>::IS_INTERP[ch as usize] {
            e.emit(*i, *i + 3, TokenKind::String);
            *i += 3;
            *line_start = false;
            let next_mode = CodeMode::InterpStr {
                quote: ch,
                triple: true,
                multiline: true,
            };
            if *sp + 1 < stack.len() {
                *sp += 1;
                stack[*sp] = next_mode;
                *mode = next_mode;
            }
        } else {
            let flags = STR_MULTILINE
                | if SpecTables::<S>::IS_RAW[ch as usize] {
                    STR_RAW
                } else {
                    0
                }
                | if S::STRING_ESCAPES { STR_ESCAPES } else { 0 };
            *i = scan_string_delim(src, *i, *i + 3, &[ch, ch, ch], flags, e);
            *line_start = *i > 0 && bytes[*i - 1] == b'\n';
        }
        return;
    }
    if SpecTables::<S>::IS_INTERP[ch as usize] {
        e.emit(*i, *i + 1, TokenKind::String);
        *i += 1;
        *line_start = false;
        let next_mode = CodeMode::InterpStr {
            quote: ch,
            triple: false,
            multiline: SpecTables::<S>::IS_MULTI[ch as usize],
        };
        if *sp + 1 < stack.len() {
            *sp += 1;
            stack[*sp] = next_mode;
            *mode = next_mode;
        }
    } else {
        let flags = if SpecTables::<S>::IS_MULTI[ch as usize] {
            STR_MULTILINE
        } else {
            0
        } | if SpecTables::<S>::IS_RAW[ch as usize] {
            STR_RAW
        } else {
            0
        } | if S::STRING_ESCAPES { STR_ESCAPES } else { 0 };
        *i = scan_string_delim(src, *i, *i + 1, &[ch], flags, e);
        *line_start = *i > 0 && bytes[*i - 1] == b'\n';
    }
}

#[inline]
fn scan_dot(
    src: &str,
    i: &mut usize,
    line_start: &mut bool,
    mode: &mut CodeMode,
    stack: &mut [CodeMode; 32],
    sp: &mut usize,
    e: &mut Emitter<'_>,
) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if *i + 1 < n && is_digit(bytes[*i + 1]) {
        let end = scan_number(src, *i);
        e.emit(*i, end, TokenKind::Number);
        *i = end;
    } else if *i + 2 < n && bytes[*i + 1] == b'.' && bytes[*i + 2] == b'.' {
        e.emit(*i, *i + 3, TokenKind::Punctuation);
        *i += 3;
    } else if *i + 1 < n && bytes[*i + 1] == b'.' {
        e.emit(*i, *i + 2, TokenKind::Punctuation);
        *i += 2;
    } else {
        e.emit(*i, *i + 1, TokenKind::Punctuation);
        *i += 1;
        if *sp + 1 < stack.len() {
            *sp += 1;
            stack[*sp] = CodeMode::AfterDot;
            *mode = CodeMode::AfterDot;
        }
    }
    *line_start = false;
}

#[inline]
#[allow(clippy::too_many_arguments)]
fn scan_ident<S: CodeSpec>(
    src: &str,
    bytes: &[u8],
    i: &mut usize,
    words: &WordTable,
    type_after: Option<&WordTable>,
    line_start: &mut bool,
    mode: &mut CodeMode,
    stack: &mut [CodeMode; 32],
    sp: &mut usize,
    e: &mut Emitter<'_>,
) {
    let n = bytes.len();
    let start = *i;
    *i += 1;
    while *i < n && SpecTables::<S>::IDENT_CONT[bytes[*i] as usize] {
        *i += 1;
    }
    if S::BANG_MACROS && *i < n && bytes[*i] == b'!' && (*i + 1 >= n || bytes[*i + 1] != b'=') {
        *i += 1;
        e.emit(start, *i, TokenKind::Func);
        *line_start = false;
        return;
    }
    let w = &src[start..*i];
    match words.lookup(w) {
        TokenKind::Keyword => {
            e.emit(start, *i, TokenKind::Keyword);
            if SpecTables::<S>::HAS_TYPE_AFTER_KEYWORDS
                && let Some(ta) = type_after
                && ta.lookup(w) == TokenKind::Keyword
                && *sp + 1 < stack.len()
            {
                *sp += 1;
                stack[*sp] = CodeMode::TypeExpect;
                *mode = CodeMode::TypeExpect;
            }
        }
        kind @ (TokenKind::Type | TokenKind::Constant) => {
            e.emit(start, *i, kind);
        }
        TokenKind::Plain if has_call_paren(src, *i) => {
            e.emit(start, *i, TokenKind::Func);
        }
        _ => {}
    }
    *line_start = false;
}

#[inline]
fn scan_punct<S: CodeSpec>(
    bytes: &[u8],
    i: &mut usize,
    line_start: &mut bool,
    mode: CodeMode,
    e: &mut Emitter<'_>,
) {
    let n = bytes.len();
    let start = *i;
    *i += 1;
    if mode != CodeMode::Root
        && let Some((interp_kind, _)) = S::INTERPOLATION
    {
        let (open_b, close_b) = match interp_kind {
            Interpolation::BackslashParen => (b'(', b')'),
            _ => (b'{', b'}'),
        };
        while *i < n {
            let b = bytes[*i];
            if SpecTables::<S>::DISPATCH[b as usize] != CC_PUNCT || b == open_b || b == close_b {
                break;
            }
            *i += 1;
        }
    } else {
        while *i < n && SpecTables::<S>::DISPATCH[bytes[*i] as usize] == CC_PUNCT {
            *i += 1;
        }
    }
    e.emit(start, *i, TokenKind::Punctuation);
    *line_start = false;
}

#[inline]
fn scan_oper<S: CodeSpec>(bytes: &[u8], i: &mut usize, line_start: &mut bool, e: &mut Emitter<'_>) {
    let n = bytes.len();
    let start = *i;
    *i += 1;
    while *i < n && SpecTables::<S>::DISPATCH[bytes[*i] as usize] == CC_OPER {
        *i += 1;
    }
    e.emit(start, *i, TokenKind::Operator);
    *line_start = false;
}

fn scan_code<S: CodeSpec>(
    src: &str,
    words: &WordTable,
    type_after: Option<&WordTable>,
    e: &mut Emitter<'_>,
) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if n == 0 {
        return;
    }

    let mut stack = [CodeMode::Root; 32];
    let mut sp = 0usize;
    let mut mode = CodeMode::Root;
    let mut i = 0usize;
    let mut line_start = true;

    while i < n && !e.stopped() {
        match mode {
            CodeMode::AfterDot => {
                let mut j = i;
                let mut ls = line_start;
                while j < n && matches!(bytes[j], b' ' | b'\t' | b'\n' | b'\r') {
                    ls = bytes[j] == b'\n';
                    j += 1;
                }
                i = j;
                line_start = ls;
                if i < n && SpecTables::<S>::IDENT_START[bytes[i] as usize] {
                    let start = i;
                    i += 1;
                    while i < n && SpecTables::<S>::IDENT_CONT[bytes[i] as usize] {
                        i += 1;
                    }
                    if has_call_paren(src, i) {
                        e.emit(start, i, TokenKind::Func);
                    }
                    line_start = false;
                }
                sp = sp.saturating_sub(1);
                mode = stack[sp];
            }
            CodeMode::TypeExpect => {
                if !(SpecTables::<S>::HAS_TYPE_AFTER_KEYWORDS || S::TYPE_AFTER_ARROW) {
                    mode = CodeMode::Root;
                    continue;
                }
                let mut j = i;
                let mut ls = line_start;
                while j < n && matches!(bytes[j], b' ' | b'\t' | b'\n' | b'\r') {
                    ls = bytes[j] == b'\n';
                    j += 1;
                }
                i = j;
                line_start = ls;
                if i < n && SpecTables::<S>::IDENT_START[bytes[i] as usize] {
                    let start = i;
                    i += 1;
                    while i < n && SpecTables::<S>::IDENT_CONT[bytes[i] as usize] {
                        i += 1;
                    }
                    let out = match words.lookup(&src[start..i]) {
                        TokenKind::Keyword => TokenKind::Keyword,
                        TokenKind::Constant => TokenKind::Constant,
                        _ => TokenKind::Type,
                    };
                    e.emit(start, i, out);
                    line_start = false;
                }
                sp = sp.saturating_sub(1);
                mode = stack[sp];
            }
            CodeMode::InterpStr {
                quote,
                triple,
                multiline,
            } => {
                let Some((interp_kind, _)) = S::INTERPOLATION else {
                    mode = CodeMode::Root;
                    continue;
                };
                let ch = bytes[i];
                if triple
                    && i + 2 < n
                    && ch == quote
                    && bytes[i + 1] == quote
                    && bytes[i + 2] == quote
                {
                    e.emit(i, i + 3, TokenKind::String);
                    i += 3;
                    line_start = false;
                    sp = sp.saturating_sub(1);
                    mode = stack[sp];
                    continue;
                }
                if !triple && ch == quote {
                    e.emit(i, i + 1, TokenKind::String);
                    i += 1;
                    line_start = false;
                    sp = sp.saturating_sub(1);
                    mode = stack[sp];
                    continue;
                }
                if !multiline && ch == b'\n' {
                    i += 1;
                    line_start = true;
                    sp = sp.saturating_sub(1);
                    mode = stack[sp];
                    continue;
                }
                let matched_interp = match interp_kind {
                    Interpolation::DollarBrace => ch == b'$' && i + 1 < n && bytes[i + 1] == b'{',
                    Interpolation::HashBrace => ch == b'#' && i + 1 < n && bytes[i + 1] == b'{',
                    Interpolation::BackslashParen => {
                        ch == b'\\' && i + 1 < n && bytes[i + 1] == b'('
                    }
                };
                if matched_interp {
                    e.emit(i, i + 2, TokenKind::Keyword);
                    i += 2;
                    line_start = false;
                    if sp + 1 < stack.len() {
                        sp += 1;
                        stack[sp] = CodeMode::InterpExpr;
                        mode = CodeMode::InterpExpr;
                    }
                    continue;
                }
                if S::STRING_ESCAPES && ch == b'\\' {
                    let esc_end = scan_escape(src, i);
                    e.emit(i, esc_end, TokenKind::Escape);
                    i = esc_end;
                    line_start = bytes[i - 1] == b'\n';
                    continue;
                }
                let start = i;
                loop {
                    line_start = bytes[i] == b'\n';
                    i += 1;
                    if i >= n {
                        break;
                    }
                    let b = bytes[i];
                    if b == quote || (!multiline && b == b'\n') {
                        break;
                    }
                    if b == b'\\'
                        && (S::STRING_ESCAPES
                            || matches!(interp_kind, Interpolation::BackslashParen))
                    {
                        break;
                    }
                    match interp_kind {
                        Interpolation::DollarBrace if b == b'$' => break,
                        Interpolation::HashBrace if b == b'#' => break,
                        _ => {}
                    }
                }
                e.emit(start, i, TokenKind::String);
            }
            CodeMode::Root | CodeMode::InterpExpr | CodeMode::InterpNested => {
                let ch = bytes[i];
                if mode != CodeMode::Root
                    && let Some((interp_kind, _)) = S::INTERPOLATION
                {
                    let (open_b, close_b) = match interp_kind {
                        Interpolation::BackslashParen => (b'(', b')'),
                        _ => (b'{', b'}'),
                    };
                    if ch == open_b {
                        e.emit(i, i + 1, TokenKind::Punctuation);
                        i += 1;
                        line_start = false;
                        if sp + 1 < stack.len() {
                            sp += 1;
                            stack[sp] = CodeMode::InterpNested;
                            mode = CodeMode::InterpNested;
                        }
                        continue;
                    }
                    if ch == close_b {
                        let kind = if mode == CodeMode::InterpExpr {
                            TokenKind::Keyword
                        } else {
                            TokenKind::Punctuation
                        };
                        e.emit(i, i + 1, kind);
                        i += 1;
                        line_start = false;
                        sp = sp.saturating_sub(1);
                        mode = stack[sp];
                        continue;
                    }
                }

                match SpecTables::<S>::DISPATCH[ch as usize] {
                    CC_RULE => {
                        if ch == b'.' && i + 1 < n && is_digit(bytes[i + 1]) {
                            let end = scan_number(src, i);
                            e.emit(i, end, TokenKind::Number);
                            i = end;
                            line_start = false;
                            continue;
                        }
                        if SpecTables::<S>::HAS_CUSTOM
                            && SpecTables::<S>::IS_CUSTOM_BYTE[ch as usize]
                            && let Some(next) = S::scan(src, i, line_start, e)
                            && next > i
                        {
                            i = next;
                            line_start = bytes[i - 1] == b'\n';
                            continue;
                        }
                        if SpecTables::<S>::HAS_PREFIX_IDENT
                            && SpecTables::<S>::IS_PREFIX_IDENT_BYTE[ch as usize]
                            && let Some(next) = try_prefix_ident(
                                src,
                                i,
                                S::PREFIX_IDENT_CONT,
                                TokenKind::Variable,
                                e,
                            )
                        {
                            i = next;
                            line_start = false;
                            continue;
                        }
                        if SpecTables::<S>::IS_LINE_COMMENT_BYTE[ch as usize] {
                            let mut matched_lc = false;
                            for &lc in S::LINE_COMMENTS {
                                if bytes[i..].starts_with(lc.as_bytes()) {
                                    let start_body = i + lc.len();
                                    let end = match find_byte(&bytes[start_body..], b'\n') {
                                        Some(nl) => start_body + nl,
                                        None => n,
                                    };
                                    emit_comment_with_todo(src, i, end, e);
                                    i = end;
                                    line_start = false;
                                    matched_lc = true;
                                    break;
                                }
                            }
                            if matched_lc {
                                continue;
                            }
                        }
                        if SpecTables::<S>::IS_BLOCK_COMMENT_BYTE[ch as usize]
                            && let Some((open_s, close_s)) = S::BLOCK_COMMENT
                            && bytes[i..].starts_with(open_s.as_bytes())
                        {
                            let mut cur = Cursor {
                                src,
                                pos: i + open_s.len(),
                            };
                            if S::NESTED_BLOCK_COMMENTS {
                                cur.scan_nested_comment(open_s, close_s);
                            } else {
                                cur.scan_until(close_s);
                            }
                            emit_comment_with_todo(src, i, cur.pos, e);
                            i = cur.pos;
                            line_start = i > 0 && bytes[i - 1] == b'\n';
                            continue;
                        }
                        if SpecTables::<S>::IS_QUOTE[ch as usize] {
                            scan_quote::<S>(
                                src,
                                bytes,
                                &mut i,
                                ch,
                                &mut line_start,
                                &mut mode,
                                &mut stack,
                                &mut sp,
                                e,
                            );
                            continue;
                        }
                        if ch == b'-' && S::TYPE_AFTER_ARROW && i + 1 < n && bytes[i + 1] == b'>' {
                            e.emit(i, i + 2, TokenKind::Operator);
                            i += 2;
                            line_start = false;
                            if sp + 1 < stack.len() {
                                sp += 1;
                                stack[sp] = CodeMode::TypeExpect;
                                mode = CodeMode::TypeExpect;
                            }
                            continue;
                        }
                        if ch == b'.' {
                            scan_dot(
                                src,
                                &mut i,
                                &mut line_start,
                                &mut mode,
                                &mut stack,
                                &mut sp,
                                e,
                            );
                            continue;
                        }
                        if SpecTables::<S>::IDENT_START[ch as usize] {
                            scan_ident::<S>(
                                src,
                                bytes,
                                &mut i,
                                words,
                                type_after,
                                &mut line_start,
                                &mut mode,
                                &mut stack,
                                &mut sp,
                                e,
                            );
                        } else if SpecTables::<S>::IS_PUNCT[ch as usize] {
                            scan_punct::<S>(bytes, &mut i, &mut line_start, mode, e);
                        } else if SpecTables::<S>::IS_OPER[ch as usize] {
                            scan_oper::<S>(bytes, &mut i, &mut line_start, e);
                        } else {
                            line_start = false;
                            i += 1;
                        }
                    }
                    CC_QUOTE => {
                        scan_quote::<S>(
                            src,
                            bytes,
                            &mut i,
                            ch,
                            &mut line_start,
                            &mut mode,
                            &mut stack,
                            &mut sp,
                            e,
                        );
                    }
                    CC_DOT => {
                        scan_dot(
                            src,
                            &mut i,
                            &mut line_start,
                            &mut mode,
                            &mut stack,
                            &mut sp,
                            e,
                        );
                    }
                    CC_SPACE => {
                        if ch == b'\n' {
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
                    }
                    CC_IDENT => {
                        scan_ident::<S>(
                            src,
                            bytes,
                            &mut i,
                            words,
                            type_after,
                            &mut line_start,
                            &mut mode,
                            &mut stack,
                            &mut sp,
                            e,
                        );
                    }
                    CC_DIGIT => {
                        let end = scan_number(src, i);
                        e.emit(i, end, TokenKind::Number);
                        i = end;
                        line_start = false;
                    }
                    CC_PUNCT => {
                        scan_punct::<S>(bytes, &mut i, &mut line_start, mode, e);
                    }
                    CC_OPER => {
                        scan_oper::<S>(bytes, &mut i, &mut line_start, e);
                    }
                    _ => {
                        line_start = false;
                        i += 1;
                        while i < n && SpecTables::<S>::DISPATCH[bytes[i] as usize] == CC_OTHER {
                            i += 1;
                        }
                    }
                }
            }
        }
    }
}
