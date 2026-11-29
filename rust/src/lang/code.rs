mod scan;

pub use scan::scan_code;

use super::shared::build_word_table;
use crate::cursor::{is_ident_cont, is_ident_start};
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

    const RULE_BYTE: [bool; 256] = {
        let mut t = [false; 256];
        let mut i = 0;
        while i < S::LEAD_BYTES.len() {
            t[S::LEAD_BYTES[i] as usize] = true;
            i += 1;
        }
        let mut p = 0;
        while p < S::PREFIX_IDENT_BYTES.len() {
            t[S::PREFIX_IDENT_BYTES[p] as usize] = true;
            p += 1;
        }
        let mut lc = 0;
        while lc < S::LINE_COMMENTS.len() {
            let bytes = S::LINE_COMMENTS[lc].as_bytes();
            if !bytes.is_empty() {
                t[bytes[0] as usize] = true;
            }
            lc += 1;
        }
        if let Some((open, _)) = S::BLOCK_COMMENT {
            let bytes = open.as_bytes();
            if !bytes.is_empty() {
                t[bytes[0] as usize] = true;
            }
        }
        let quotes = S::QUOTES.as_bytes();
        let mut q = 0;
        while q < quotes.len() {
            t[quotes[q] as usize] = true;
            q += 1;
        }
        if S::TYPE_AFTER_ARROW {
            t[b'-' as usize] = true;
        }
        t[b'.' as usize] = true;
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

    const PLAIN_PUNCT: [bool; 256] = {
        let mut t = Self::IS_PUNCT;
        let mut b = 0;
        while b < 256 {
            if Self::RULE_BYTE[b] {
                t[b] = false;
            }
            b += 1;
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

    const PLAIN_OPER: [bool; 256] = {
        let mut t = Self::IS_OPER;
        let mut b = 0;
        while b < 256 {
            if Self::RULE_BYTE[b] {
                t[b] = false;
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
