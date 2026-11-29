use std::sync::OnceLock;

use crate::cursor::{Cursor, find_byte, find_bytes, is_ident_cont, is_ident_start, scan_escape};
use crate::lang::state_helpers::{
    CodeConfig, CodeFlags, InterpKind, build_code_grammar, scan_escaped_delim_string,
};
use crate::machine::{StateRule, StepResult};
use crate::{Emitter, Grammar, TokenKind};

static GO_GRAM: OnceLock<Grammar> = OnceLock::new();
static C_GRAM: OnceLock<Grammar> = OnceLock::new();
static CPP_GRAM: OnceLock<Grammar> = OnceLock::new();
static CS_GRAM: OnceLock<Grammar> = OnceLock::new();
static JAVA_GRAM: OnceLock<Grammar> = OnceLock::new();
static KT_GRAM: OnceLock<Grammar> = OnceLock::new();
static SWIFT_GRAM: OnceLock<Grammar> = OnceLock::new();
static RS_GRAM: OnceLock<Grammar> = OnceLock::new();
static ZIG_GRAM: OnceLock<Grammar> = OnceLock::new();
static DART_GRAM: OnceLock<Grammar> = OnceLock::new();
static PHP_GRAM: OnceLock<Grammar> = OnceLock::new();
static SQL_GRAM: OnceLock<Grammar> = OnceLock::new();

/// Returns the Go grammar.
#[must_use]
pub fn go() -> &'static Grammar {
    GO_GRAM.get_or_init(|| {
        build_code_grammar(
            "go",
            CodeConfig {
                line_comments: &["//"],
                block_open: "/*",
                block_close: "*/",
                flags: CodeFlags::TODO.with(CodeFlags::ESCAPES),
                quotes: "\"'`",
                multi_line_quotes: "`",
                raw_quotes: "`",
                keywords: "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var",
                types: "any bool byte comparable complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr",
                constants: "true false nil iota",
                type_intro_keywords: "type",
                ..CodeConfig::default()
            },
            &["golang"],
        )
    })
}

/// Returns the C grammar.
#[must_use]
pub fn c() -> &'static Grammar {
    C_GRAM.get_or_init(|| {
        build_code_grammar(
            "c",
            CodeConfig {
                line_comments: &["//"],
                block_open: "/*",
                block_close: "*/",
                flags: CodeFlags::TODO.with(CodeFlags::ESCAPES),
                quotes: "\"'",
                keywords: "alignas alignof auto break case const constexpr continue default do else enum extern for goto if inline register restrict return sizeof static static_assert struct switch thread_local typedef typeof union volatile while",
                types: "bool char double float int long short signed unsigned void size_t ssize_t ptrdiff_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t FILE",
                constants: "true false NULL nullptr",
                type_intro_keywords: "struct enum union typedef",
                extra_rules: Some(|| {
                    vec![StateRule::line_start("#", |src, pos, _, e| {
                        scan_c_preprocessor(src, pos, c(), e)
                    })]
                }),
                ..CodeConfig::default()
            },
            &["h"],
        )
    })
}

/// Returns the C++ grammar.
#[must_use]
pub fn cpp() -> &'static Grammar {
    CPP_GRAM.get_or_init(|| {
        build_code_grammar(
            "cpp",
            CodeConfig {
                line_comments: &["//"],
                block_open: "/*",
                block_close: "*/",
                flags: CodeFlags::TODO.with(CodeFlags::ESCAPES),
                quotes: "\"'",
                keywords: "alignas alignof and and_eq asm auto bitand bitor break case catch class compl concept const consteval constexpr constinit const_cast continue co_await co_return co_yield decltype default delete do dynamic_cast else enum explicit export extern final for friend goto if inline mutable namespace new noexcept not not_eq operator or or_eq override private protected public register reinterpret_cast requires return sizeof static static_assert static_cast struct switch template this thread_local throw try typedef typeid typename union using virtual volatile while xor xor_eq",
                types: "bool char char8_t char16_t char32_t double float int long short signed unsigned void wchar_t size_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t std string string_view vector map unordered_map optional variant span unique_ptr shared_ptr",
                constants: "true false NULL nullptr",
                type_intro_keywords: "class struct enum union typename typedef concept new",
                extra_rules: Some(|| {
                    vec![
                        StateRule::line_start("#", |src, pos, _, e| {
                            scan_c_preprocessor(src, pos, cpp(), e)
                        }),
                        StateRule::custom("R", |src, pos, _, e| try_cpp_raw_string(src, pos, e)),
                    ]
                }),
                ..CodeConfig::default()
            },
            &["c++", "cc", "cxx", "hpp"],
        )
    })
}

/// Returns the C# grammar.
#[must_use]
pub fn cs() -> &'static Grammar {
    CS_GRAM.get_or_init(|| {
        build_code_grammar(
            "cs",
            CodeConfig {
                line_comments: &["//"],
                block_open: "/*",
                block_close: "*/",
                flags: CodeFlags::TODO.with(CodeFlags::ESCAPES),
                quotes: "\"'",
                keywords: "abstract as async await base break case catch checked class const continue default delegate do else enum event explicit extern finally fixed for foreach get goto if implicit in interface internal is lock namespace new operator out override params private protected public readonly ref required return sealed set sizeof stackalloc static struct switch this throw try typeof unchecked unsafe using var virtual volatile when where while yield",
                types: "bool byte char decimal double float int long nint nuint object sbyte short string uint ulong ushort void dynamic Task List Dictionary",
                constants: "true false null",
                type_intro_keywords: "class struct interface enum record new as is",
                extra_rules: Some(|| {
                    vec![StateRule::line_start("#", |src, pos, _, e| {
                        scan_c_preprocessor(src, pos, cs(), e)
                    })]
                }),
                ..CodeConfig::default()
            },
            &["csharp", "c#"],
        )
    })
}

/// Returns the Java grammar.
#[must_use]
pub fn java() -> &'static Grammar {
    JAVA_GRAM.get_or_init(|| {
        build_code_grammar(
            "java",
            CodeConfig {
                line_comments: &["//"],
                block_open: "/*",
                block_close: "*/",
                flags: CodeFlags::TODO
                    .with(CodeFlags::TRIPLE_QUOTES)
                    .with(CodeFlags::ESCAPES),
                quotes: "\"'",
                extra_ident: "$",
                keywords: "abstract assert break case catch class const continue default do else enum exports extends final finally for goto if implements import instanceof interface module native new non-sealed open opens package permits private protected public record requires return sealed static strictfp super switch synchronized this throw throws to transient transitive try uses var volatile when while with yield",
                types: "boolean byte char double float int long short void Boolean Byte Character Double Float Integer Long Short String Object List Map Set Optional",
                constants: "true false null",
                type_intro_keywords: "class interface enum record extends implements new instanceof",
                extra_rules: Some(|| vec![StateRule::prefix_ident(b'@', "", TokenKind::Variable)]),
                ..CodeConfig::default()
            },
            &[],
        )
    })
}

/// Returns the Kotlin grammar.
#[must_use]
pub fn kt() -> &'static Grammar {
    KT_GRAM.get_or_init(|| {
        build_code_grammar(
            "kt",
            CodeConfig {
                line_comments: &["//"],
                block_open: "/*",
                block_close: "*/",
                flags: CodeFlags::NESTED_COMMENTS
                    .with(CodeFlags::TODO)
                    .with(CodeFlags::TRIPLE_QUOTES)
                    .with(CodeFlags::ESCAPES),
                quotes: "\"'",
                interp: InterpKind::DollarBrace,
                interp_quotes: "\"",
                keywords: "abstract actual annotation as break by catch class companion const constructor continue crossinline data delegate do dynamic else enum expect external final finally for fun get if import in infix init inline inner interface internal is lateinit noinline object open operator out override package private protected public reified return sealed set super suspend tailrec this throw try typealias val var vararg when where while",
                types: "Any Boolean Byte Char Double Float Int Long Nothing Number Short String Unit Array List MutableList Map MutableMap Set Pair Result",
                constants: "true false null",
                type_intro_keywords: "class interface object enum typealias as is",
                extra_rules: Some(|| vec![StateRule::prefix_ident(b'@', "", TokenKind::Variable)]),
                ..CodeConfig::default()
            },
            &["kotlin", "kts"],
        )
    })
}

/// Returns the Swift grammar.
#[must_use]
pub fn swift() -> &'static Grammar {
    SWIFT_GRAM.get_or_init(|| {
        build_code_grammar(
            "swift",
            CodeConfig {
                line_comments: &["//"],
                block_open: "/*",
                block_close: "*/",
                flags: CodeFlags::NESTED_COMMENTS
                    .with(CodeFlags::TODO)
                    .with(CodeFlags::TRIPLE_QUOTES)
                    .with(CodeFlags::ESCAPES)
                    .with(CodeFlags::ARROW_RETURN_TYPE),
                quotes: "\"'",
                interp: InterpKind::BackslashParen,
                keywords: "actor any as associatedtype async await break case catch class continue default defer do else enum extension fallthrough fileprivate final for func guard if import in init inout internal is isolated lazy let mutating nonisolated nonmutating open operator optional override private protocol public repeat required rethrows return self Self some static struct subscript super switch throw throws try typealias unowned var weak where while",
                types: "Any AnyObject Bool Character Double Float Int Int8 Int16 Int32 Int64 UInt String Void Array Dictionary Set Optional Result Never",
                constants: "true false nil",
                type_intro_keywords: "class struct enum protocol extension typealias as is",
                extra_rules: Some(|| vec![StateRule::prefix_ident(b'@', "", TokenKind::Variable)]),
                ..CodeConfig::default()
            },
            &[],
        )
    })
}

/// Returns the Rust grammar.
#[must_use]
pub fn rs() -> &'static Grammar {
    RS_GRAM.get_or_init(|| {
        build_code_grammar(
            "rs",
            CodeConfig {
                line_comments: &["//"],
                block_open: "/*",
                block_close: "*/",
                flags: CodeFlags::NESTED_COMMENTS
                    .with(CodeFlags::TODO)
                    .with(CodeFlags::ESCAPES)
                    .with(CodeFlags::ARROW_RETURN_TYPE)
                    .with(CodeFlags::MACRO_BANG),
                quotes: "\"",
                multi_line_quotes: "\"",
                keywords: "as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type union unsafe use where while yield",
                types: "bool char f32 f64 i8 i16 i32 i64 i128 isize str u8 u16 u32 u64 u128 usize Box Option Result String Vec Cow Arc Rc",
                constants: "true false None Some Ok Err",
                type_intro_keywords: "struct enum trait type impl",
                extra_rules: Some(|| {
                    vec![
                        StateRule::custom("#", |src, pos, _, e| try_rust_custom(src, pos, e)),
                        StateRule::custom("rbc", |src, pos, _, e| try_rust_string(src, pos, e)),
                        StateRule::custom("'", |src, pos, _, e| scan_rust_lifetime_or_char(src, pos, e)),
                    ]
                }),
                ..CodeConfig::default()
            },
            &["rust"],
        )
    })
}

/// Returns the Zig grammar.
#[must_use]
pub fn zig() -> &'static Grammar {
    ZIG_GRAM.get_or_init(|| {
        build_code_grammar(
            "zig",
            CodeConfig {
                line_comments: &["//"],
                flags: CodeFlags::TODO.with(CodeFlags::ESCAPES),
                quotes: "\"'",
                keywords: "addrspace align allowzero and anyframe anytype asm async await break callconv catch comptime const continue defer else enum errdefer error export extern fn for if inline linksection noalias noinline nosuspend or orelse packed pub resume return struct suspend switch test threadlocal try union unreachable usingnamespace var volatile while",
                types: "bool comptime_float comptime_int f16 f32 f64 f80 f128 i8 i16 i32 i64 i128 isize noreturn type u8 u16 u32 u64 u128 usize void anyerror",
                constants: "true false null undefined",
                extra_rules: Some(|| {
                    vec![StateRule::custom("\\@", |src, pos, _, e| {
                        try_zig_custom(src, pos, e)
                    })]
                }),
                ..CodeConfig::default()
            },
            &[],
        )
    })
}

/// Returns the Dart grammar.
#[must_use]
pub fn dart() -> &'static Grammar {
    DART_GRAM.get_or_init(|| {
        build_code_grammar(
            "dart",
            CodeConfig {
                line_comments: &["//"],
                block_open: "/*",
                block_close: "*/",
                flags: CodeFlags::NESTED_COMMENTS
                    .with(CodeFlags::TODO)
                    .with(CodeFlags::TRIPLE_QUOTES)
                    .with(CodeFlags::ESCAPES),
                quotes: "\"'",
                interp: InterpKind::DollarBrace,
                extra_ident: "$",
                keywords: "abstract as assert async await base break case catch class const continue covariant default deferred do dynamic else enum export extends extension external factory final finally for get hide if implements import in interface is late library mixin new on operator part required rethrow return sealed set show static super switch sync this throw try typedef var void when while with yield",
                types: "bool double int num String Object List Map Set Future Stream Iterable dynamic Never",
                constants: "true false null",
                type_intro_keywords: "class mixin enum interface extension typedef extends implements new as is",
                extra_rules: Some(|| vec![StateRule::prefix_ident(b'@', "", TokenKind::Variable)]),
                ..CodeConfig::default()
            },
            &[],
        )
    })
}

/// Returns the PHP grammar.
#[must_use]
pub fn php() -> &'static Grammar {
    PHP_GRAM.get_or_init(|| {
        build_code_grammar(
            "php",
            CodeConfig {
                line_comments: &["//", "#"],
                block_open: "/*",
                block_close: "*/",
                flags: CodeFlags::TODO.with(CodeFlags::ESCAPES),
                quotes: "\"'",
                multi_line_quotes: "\"'",
                raw_quotes: "'",
                interp: InterpKind::DollarBrace,
                interp_quotes: "\"",
                keywords: "abstract and array as break callable case catch class clone const continue declare default die do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile enum eval exit extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield",
                types: "bool float int iterable mixed never object string void self parent",
                constants: "true false null TRUE FALSE NULL",
                type_intro_keywords: "class interface trait enum extends implements new instanceof",
                extra_rules: Some(|| {
                    vec![
                        StateRule::custom("<?", |src, pos, _, e| try_php_tag(src, pos, e)),
                        StateRule::prefix_ident(b'$', "", TokenKind::Variable),
                    ]
                }),
                ..CodeConfig::default()
            },
            &[],
        )
    })
}

/// Returns the SQL grammar.
#[must_use]
pub fn sql() -> &'static Grammar {
    SQL_GRAM.get_or_init(|| {
        build_code_grammar(
            "sql",
            CodeConfig {
                line_comments: &["--", "#"],
                block_open: "/*",
                block_close: "*/",
                flags: CodeFlags::TODO.with(CodeFlags::FOLD_CASE),
                quotes: "'\"",
                multi_line_quotes: "'\"",
                raw_quotes: "'\"",
                keywords: "add all alter and any as asc begin between by case check column commit constraint create cross default delete desc distinct drop else end except exists explain foreign from full group having if in index inner insert intersect into is join key left like limit not nullif offset on or order outer primary recursive references returning right rollback select set table then to transaction truncate union unique update using values view when where with",
                types: "bigint binary bit blob boolean char clob date datetime decimal double float int integer json jsonb nchar numeric nvarchar real serial smallint text time timestamp uuid varbinary varchar",
                constants: "true false null",
                ..CodeConfig::default()
            },
            &["postgres", "postgresql", "sqlite", "mysql"],
        )
    })
}

fn scan_c_preprocessor(
    src: &str,
    pos: usize,
    self_grammar: &'static Grammar,
    e: &mut Emitter<'_>,
) -> StepResult {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut end = match find_byte(&bytes[pos + 1..], b'\n') {
        Some(nl) => pos + 1 + nl,
        None => n,
    };
    while end < n && end > pos && bytes[end - 1] == b'\\' {
        if let Some(nl) = find_byte(&bytes[end + 1..], b'\n') {
            end = end + 1 + nl;
        } else {
            end = n;
            break;
        }
    }

    let mut cur = pos + 1;
    while cur < end && matches!(bytes[cur], b' ' | b'\t') {
        cur += 1;
    }
    let kw_start = cur;
    while cur < end && is_ident_cont(bytes[cur]) {
        cur += 1;
    }
    if cur > kw_start {
        e.emit(pos, cur, TokenKind::Keyword);
        if &bytes[kw_start..cur] == b"include" {
            let mut rest = cur;
            while rest < end && matches!(bytes[rest], b' ' | b'\t') {
                rest += 1;
            }
            if rest < end
                && bytes[rest] == b'<'
                && let Some(close_idx) = find_byte(&bytes[rest..end], b'>')
            {
                e.emit(rest, rest + close_idx + 1, TokenKind::String);
                return StepResult::matched(end);
            }
        }
    } else {
        e.emit(pos, pos + 1, TokenKind::Keyword);
    }
    if cur < end {
        e.embed_grammar(src, cur, end, Some(self_grammar), TokenKind::Plain);
    }
    StepResult::matched(end)
}

fn try_rust_string(src: &str, pos: usize, e: &mut Emitter<'_>) -> StepResult {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut p = pos;
    match bytes[p] {
        b'b' | b'c' => {
            p += 1;
            if p < n && bytes[p] == b'r' {
                p += 1;
            }
        }
        b'r' => p += 1,
        _ => {}
    }
    if p >= n {
        return StepResult::MISS;
    }
    if bytes[pos] != b'r' && p == pos + 1 && bytes[p] == b'"' {
        let end = scan_escaped_delim_string(src, pos, p + 1, "\"", true, true, e);
        return StepResult::matched(end);
    }
    if bytes[p] == b'"' {
        let end = match find_byte(&bytes[p + 1..], b'"') {
            Some(idx) => p + 1 + idx + 1,
            None => n,
        };
        e.emit(pos, end, TokenKind::String);
        return StepResult::matched(end);
    }
    if bytes[p] == b'#' {
        let mut hashes = 0usize;
        while p < n && bytes[p] == b'#' {
            hashes += 1;
            p += 1;
        }
        if p < n && bytes[p] == b'"' {
            let mut i = p + 1;
            while i < n {
                let Some(idx) = find_byte(&bytes[i..], b'"') else {
                    break;
                };
                let q_pos = i + idx + 1;
                if q_pos + hashes <= n && bytes[q_pos..q_pos + hashes].iter().all(|&b| b == b'#') {
                    let end = q_pos + hashes;
                    e.emit(pos, end, TokenKind::String);
                    return StepResult::matched(end);
                }
                i = q_pos;
            }
            e.emit(pos, n, TokenKind::String);
            return StepResult::matched(n);
        }
    }
    StepResult::MISS
}

fn scan_rust_lifetime_or_char(src: &str, pos: usize, e: &mut Emitter<'_>) -> StepResult {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if pos + 1 >= n {
        e.emit(pos, n, TokenKind::Punctuation);
        return StepResult::matched(n);
    }
    let next = bytes[pos + 1];
    if next == b'\\' {
        let esc_end = scan_escape(src, pos + 1);
        if esc_end < n && bytes[esc_end] == b'\'' {
            let end = esc_end + 1;
            e.emit(pos, pos + 1, TokenKind::String);
            e.emit(pos + 1, esc_end, TokenKind::Escape);
            e.emit(esc_end, end, TokenKind::String);
            return StepResult::matched(end);
        }
        let end = scan_escaped_delim_string(src, pos, pos + 1, "'", false, true, e);
        return StepResult::matched(end);
    }
    for k in 1..=4 {
        if pos + 1 + k >= n || bytes[pos + 1 + k] == b'\n' {
            break;
        }
        if bytes[pos + 1 + k] == b'\'' {
            let end = pos + 2 + k;
            e.emit(pos, end, TokenKind::String);
            return StepResult::matched(end);
        }
    }
    if is_ident_start(next) {
        let mut end = pos + 2;
        while end < n && is_ident_cont(bytes[end]) {
            end += 1;
        }
        if &bytes[pos + 1..end] == b"static" {
            e.emit(pos, end, TokenKind::Keyword);
        } else {
            e.emit(pos, end, TokenKind::Type);
        }
        return StepResult::matched(end);
    }
    e.emit(pos, pos + 1, TokenKind::Punctuation);
    StepResult::matched(pos + 1)
}

fn try_cpp_raw_string(src: &str, pos: usize, e: &mut Emitter<'_>) -> StepResult {
    let bytes = src.as_bytes();
    if bytes[pos] != b'R' || pos + 1 >= bytes.len() || bytes[pos + 1] != b'"' {
        return StepResult::MISS;
    }
    let Some(paren) = find_byte(&bytes[pos + 2..], b'(') else {
        return StepResult::MISS;
    };
    if paren > 16 {
        return StepResult::MISS;
    }
    let delim = &bytes[pos + 2..pos + 2 + paren];
    if delim
        .iter()
        .any(|&b| matches!(b, b' ' | b'\t' | b'\n' | b'\r' | b'\\' | b')'))
    {
        return StepResult::MISS;
    }
    let mut close_seq = String::with_capacity(paren + 2);
    close_seq.push(')');
    close_seq.push_str(&src[pos + 2..pos + 2 + paren]);
    close_seq.push('"');
    let body_start = pos + 2 + paren + 1;
    let end = match find_bytes(&bytes[body_start..], close_seq.as_bytes()) {
        Some(idx) => body_start + idx + close_seq.len(),
        None => bytes.len(),
    };
    e.emit(pos, end, TokenKind::String);
    StepResult::matched(end)
}

fn try_rust_custom(src: &str, pos: usize, e: &mut Emitter<'_>) -> StepResult {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if bytes[pos] == b'#'
        && pos + 1 < n
        && (bytes[pos + 1] == b'['
            || (bytes[pos + 1] == b'!' && pos + 2 < n && bytes[pos + 2] == b'['))
    {
        let mut cur = Cursor { src, pos: pos + 1 };
        if cur.peek() == b'!' {
            cur.pos += 1;
        }
        cur.pos += 1;
        cur.scan_balanced(b'[', b']', true);
        e.emit(pos, cur.pos, TokenKind::Variable);
        return StepResult::matched(cur.pos);
    }
    StepResult::MISS
}

fn try_zig_custom(src: &str, pos: usize, e: &mut Emitter<'_>) -> StepResult {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if bytes[pos] == b'\\' && pos + 1 < n && bytes[pos + 1] == b'\\' {
        let end = match find_byte(&bytes[pos + 2..], b'\n') {
            Some(nl) => pos + 2 + nl,
            None => n,
        };
        e.emit(pos, end, TokenKind::String);
        return StepResult::matched(end);
    }
    if bytes[pos] == b'@' && pos + 1 < n && is_ident_start(bytes[pos + 1]) {
        let mut end = pos + 2;
        while end < n && is_ident_cont(bytes[end]) {
            end += 1;
        }
        e.emit(pos, end, TokenKind::Func);
        return StepResult::matched(end);
    }
    StepResult::MISS
}

fn try_php_tag(src: &str, pos: usize, e: &mut Emitter<'_>) -> StepResult {
    let rest = &src.as_bytes()[pos..];
    if rest.starts_with(b"<?php") {
        e.emit(pos, pos + 5, TokenKind::Keyword);
        return StepResult::matched(pos + 5);
    }
    if rest.starts_with(b"<?=") {
        e.emit(pos, pos + 3, TokenKind::Keyword);
        return StepResult::matched(pos + 3);
    }
    if rest.starts_with(b"?>") {
        e.emit(pos, pos + 2, TokenKind::Keyword);
        return StepResult::matched(pos + 2);
    }
    StepResult::MISS
}
