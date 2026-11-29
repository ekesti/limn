#[cfg(any(
    feature = "lang-clike",
    feature = "lang-scripting",
    feature = "lang-data"
))]
mod scan;

#[cfg(any(
    feature = "lang-clike",
    feature = "lang-scripting",
    feature = "lang-data"
))]
pub use scan::scan_code;

#[cfg(any(
    feature = "lang-js",
    feature = "lang-clike",
    feature = "lang-scripting",
    feature = "lang-data"
))]
use crate::cursor::{find_byte, find_bytes, scan_escape};
#[cfg(any(
    feature = "lang-clike",
    feature = "lang-scripting",
    feature = "lang-data"
))]
use crate::cursor::{is_ident_cont, is_ident_start};
#[cfg(any(
    feature = "lang-js",
    feature = "lang-clike",
    feature = "lang-scripting",
    feature = "lang-data"
))]
use crate::{Emitter, TokenKind, WordGroup, WordTable};

#[allow(dead_code)]
#[derive(Copy, Clone, PartialEq, Eq)]
pub enum Interpolation {
    DollarBrace,
    HashBrace,
    BackslashParen,
}

#[cfg(any(
    feature = "lang-clike",
    feature = "lang-scripting",
    feature = "lang-data"
))]
pub trait CodeSpec: 'static {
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
    const CUSTOM_LEAD_BYTES: &'static [u8] = b"";

    #[inline]
    fn scan_custom(
        _src: &str,
        _pos: usize,
        _line_start: bool,
        _e: &mut Emitter<'_>,
    ) -> Option<usize> {
        None
    }
}

#[cfg(any(
    feature = "lang-clike",
    feature = "lang-scripting",
    feature = "lang-data"
))]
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

#[cfg(any(
    feature = "lang-clike",
    feature = "lang-scripting",
    feature = "lang-data"
))]
struct SpecTables<S: CodeSpec>(core::marker::PhantomData<S>);

#[cfg(any(
    feature = "lang-clike",
    feature = "lang-scripting",
    feature = "lang-data"
))]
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
        while i < S::CUSTOM_LEAD_BYTES.len() {
            t[S::CUSTOM_LEAD_BYTES[i] as usize] = true;
            i += 1;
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

    const HAS_CUSTOM: bool = !S::CUSTOM_LEAD_BYTES.is_empty();

    const IS_CUSTOM_BYTE: [bool; 256] = {
        let mut t = [false; 256];
        let mut i = 0;
        while i < S::CUSTOM_LEAD_BYTES.len() {
            t[S::CUSTOM_LEAD_BYTES[i] as usize] = true;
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

#[cfg(any(
    feature = "lang-js",
    feature = "lang-clike",
    feature = "lang-scripting",
    feature = "lang-data"
))]
pub fn build_word_table(
    keywords: &str,
    types: &str,
    constants: &str,
    case_insensitive: bool,
) -> WordTable {
    let mut groups = Vec::with_capacity(3);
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
    WordTable::new(case_insensitive, &groups)
}

#[cfg(any(
    feature = "lang-clike",
    feature = "lang-scripting",
    feature = "lang-data"
))]
pub fn build_code_grammar<S: CodeSpec>(name: &str, aliases: &[&str]) -> crate::Grammar {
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
    crate::Grammar::new(name, aliases, move |src, e| {
        scan_code::<S>(src, &words, type_after.as_ref(), e);
    })
}

#[cfg(any(
    feature = "lang-clike",
    feature = "lang-data",
    feature = "lang-scripting"
))]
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

#[cfg(any(
    feature = "lang-js",
    feature = "lang-clike",
    feature = "lang-scripting",
    feature = "lang-data"
))]
fn scan_string_delim_body(
    src: &str,
    start: usize,
    body_pos: usize,
    close_b: &[u8],
    flags: u8,
    e: &mut Emitter<'_>,
) -> usize {
    let multiline = (flags & 1) != 0;
    let raw = (flags & 2) != 0;
    let escapes = (flags & 4) != 0;
    let bytes = src.as_bytes();
    let n = bytes.len();

    if raw {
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

#[cfg(any(
    feature = "lang-clike",
    feature = "lang-scripting",
    feature = "lang-data"
))]
fn scan_string_delim_flags(
    src: &str,
    start: usize,
    close_b: &[u8],
    multiline: bool,
    raw: bool,
    escapes: bool,
    e: &mut Emitter<'_>,
) -> usize {
    scan_string_delim_body(
        src,
        start,
        start + close_b.len(),
        close_b,
        u8::from(multiline) | (u8::from(raw) << 1) | (u8::from(escapes) << 2),
        e,
    )
}

#[cfg(any(
    feature = "lang-js",
    feature = "lang-clike",
    feature = "lang-scripting"
))]
pub fn scan_escaped_delim_string(
    src: &str,
    start: usize,
    body_pos: usize,
    close_delim: &str,
    multiline: bool,
    escapes: bool,
    e: &mut Emitter<'_>,
) -> usize {
    scan_string_delim_body(
        src,
        start,
        body_pos,
        close_delim.as_bytes(),
        u8::from(multiline) | (u8::from(escapes) << 2),
        e,
    )
}

#[cfg(any(
    feature = "lang-clike",
    feature = "lang-scripting",
    feature = "lang-data"
))]
macro_rules! define_code_lang {
    (@items) => {};
    (@items , $($rest:tt)*) => {
        crate::lang::code::define_code_lang!(@items $($rest)*);
    };
    (@items keywords: $v:expr $(, $($rest:tt)*)?) => {
        const KEYWORDS: &'static str = $v;
        $(crate::lang::code::define_code_lang!(@items $($rest)*);)?
    };
    (@items types: $v:expr $(, $($rest:tt)*)?) => {
        const TYPES: &'static str = $v;
        $(crate::lang::code::define_code_lang!(@items $($rest)*);)?
    };
    (@items constants: $v:expr $(, $($rest:tt)*)?) => {
        const CONSTANTS: &'static str = $v;
        $(crate::lang::code::define_code_lang!(@items $($rest)*);)?
    };
    (@items type_after_keywords: $v:expr $(, $($rest:tt)*)?) => {
        const TYPE_AFTER_KEYWORDS: &'static str = $v;
        $(crate::lang::code::define_code_lang!(@items $($rest)*);)?
    };
    (@items case_insensitive: $v:expr $(, $($rest:tt)*)?) => {
        const CASE_INSENSITIVE: bool = $v;
        $(crate::lang::code::define_code_lang!(@items $($rest)*);)?
    };
    (@items line_comments: $v:expr $(, $($rest:tt)*)?) => {
        const LINE_COMMENTS: &'static [&'static str] = $v;
        $(crate::lang::code::define_code_lang!(@items $($rest)*);)?
    };
    (@items block_comment: $v:expr $(, $($rest:tt)*)?) => {
        const BLOCK_COMMENT: Option<(&'static str, &'static str)> = $v;
        $(crate::lang::code::define_code_lang!(@items $($rest)*);)?
    };
    (@items nested_block_comments: $v:expr $(, $($rest:tt)*)?) => {
        const NESTED_BLOCK_COMMENTS: bool = $v;
        $(crate::lang::code::define_code_lang!(@items $($rest)*);)?
    };
    (@items quotes: $v:expr $(, $($rest:tt)*)?) => {
        const QUOTES: &'static str = $v;
        $(crate::lang::code::define_code_lang!(@items $($rest)*);)?
    };
    (@items multiline_quotes: $v:expr $(, $($rest:tt)*)?) => {
        const MULTILINE_QUOTES: &'static str = $v;
        $(crate::lang::code::define_code_lang!(@items $($rest)*);)?
    };
    (@items raw_quotes: $v:expr $(, $($rest:tt)*)?) => {
        const RAW_QUOTES: &'static str = $v;
        $(crate::lang::code::define_code_lang!(@items $($rest)*);)?
    };
    (@items triple_quotes: $v:expr $(, $($rest:tt)*)?) => {
        const TRIPLE_QUOTES: bool = $v;
        $(crate::lang::code::define_code_lang!(@items $($rest)*);)?
    };
    (@items string_escapes: $v:expr $(, $($rest:tt)*)?) => {
        const STRING_ESCAPES: bool = $v;
        $(crate::lang::code::define_code_lang!(@items $($rest)*);)?
    };
    (@items interpolation: $v:expr $(, $($rest:tt)*)?) => {
        const INTERPOLATION: Option<(crate::lang::code::Interpolation, &'static str)> = $v;
        $(crate::lang::code::define_code_lang!(@items $($rest)*);)?
    };
    (@items type_after_arrow: $v:expr $(, $($rest:tt)*)?) => {
        const TYPE_AFTER_ARROW: bool = $v;
        $(crate::lang::code::define_code_lang!(@items $($rest)*);)?
    };
    (@items bang_macros: $v:expr $(, $($rest:tt)*)?) => {
        const BANG_MACROS: bool = $v;
        $(crate::lang::code::define_code_lang!(@items $($rest)*);)?
    };
    (@items ident_start_extra: $v:expr $(, $($rest:tt)*)?) => {
        const IDENT_START_EXTRA: &'static str = $v;
        $(crate::lang::code::define_code_lang!(@items $($rest)*);)?
    };
    (@items ident_cont_extra: $v:expr $(, $($rest:tt)*)?) => {
        const IDENT_CONT_EXTRA: &'static str = $v;
        $(crate::lang::code::define_code_lang!(@items $($rest)*);)?
    };
    (@items custom_lead_bytes: $v:expr $(, $($rest:tt)*)?) => {
        const CUSTOM_LEAD_BYTES: &'static [u8] = $v;
        $(crate::lang::code::define_code_lang!(@items $($rest)*);)?
    };
    (@items fn scan_custom($src:ident : &str, $pos:ident : usize, $ls:ident : bool, $e:ident : &mut Emitter<'_>) -> Option<usize> $body:block $($rest:tt)*) => {
        #[inline]
        fn scan_custom($src: &str, $pos: usize, $ls: bool, $e: &mut crate::Emitter<'_>) -> Option<usize> $body
        crate::lang::code::define_code_lang!(@items $($rest)*);
    };
    (
        $(#[$meta:meta])*
        $fn_name:ident { $($body:tt)* }
    ) => {
        crate::lang::code::define_code_lang! {
            $(#[$meta])*
            $fn_name(name: stringify!($fn_name), aliases: &[]) { $($body)* }
        }
    };
    (
        $(#[$meta:meta])*
        $fn_name:ident(aliases: $aliases:expr) { $($body:tt)* }
    ) => {
        crate::lang::code::define_code_lang! {
            $(#[$meta])*
            $fn_name(name: stringify!($fn_name), aliases: $aliases) { $($body)* }
        }
    };
    (
        $(#[$meta:meta])*
        $fn_name:ident(name: $name:expr, aliases: $aliases:expr) { $($body:tt)* }
    ) => {
        $(#[$meta])*
        #[must_use]
        pub fn $fn_name() -> &'static crate::Grammar {
            static GRAM: std::sync::OnceLock<crate::Grammar> = std::sync::OnceLock::new();

            struct Spec;
            impl crate::lang::code::CodeSpec for Spec {
                crate::lang::code::define_code_lang!(@items $($body)*);
            }

            GRAM.get_or_init(|| crate::lang::code::build_code_grammar::<Spec>($name, $aliases))
        }
    };
}

#[cfg(any(
    feature = "lang-clike",
    feature = "lang-scripting",
    feature = "lang-data"
))]
pub(crate) use define_code_lang;
