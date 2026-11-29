mod helpers;

use helpers::{
    scan_c_preprocessor, scan_rust_lifetime_or_char, try_cpp_raw_string, try_php_tag,
    try_rust_custom, try_rust_string, try_zig_custom,
};

use crate::TokenKind;
use crate::lang::code::{Interpolation, define_code_lang, try_prefix_ident};

define_code_lang! {
    /// Returns the Go grammar.
    go(aliases: &["golang"]) {
        keywords: "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var",
        types: "any bool byte comparable complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr",
        constants: "true false nil iota",
        type_after_keywords: "type",

        line_comments: &["//"],
        block_comment: Some(("/*", "*/")),
        quotes: "\"'`",
        multiline_quotes: "`",
        raw_quotes: "`",
        string_escapes: true,
    }
}

define_code_lang! {
    /// Returns the C grammar.
    c(aliases: &["h"]) {
        keywords: "alignas alignof auto break case const constexpr continue default do else enum extern for goto if inline register restrict return sizeof static static_assert struct switch thread_local typedef typeof union volatile while",
        types: "bool char double float int long short signed unsigned void size_t ssize_t ptrdiff_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t FILE",
        constants: "true false NULL nullptr",
        type_after_keywords: "struct enum union typedef",

        line_comments: &["//"],
        block_comment: Some(("/*", "*/")),
        quotes: "\"'",
        string_escapes: true,
        custom_lead_bytes: b"#",

        fn scan_custom(src: &str, pos: usize, line_start: bool, e: &mut Emitter<'_>) -> Option<usize> {
            if line_start {
                scan_c_preprocessor(src, pos, c(), e)
            } else {
                None
            }
        }
    }
}

define_code_lang! {
    /// Returns the C++ grammar.
    cpp(aliases: &["c++", "cc", "cxx", "hpp"]) {
        keywords: "alignas alignof and and_eq asm auto bitand bitor break case catch class compl concept const consteval constexpr constinit const_cast continue co_await co_return co_yield decltype default delete do dynamic_cast else enum explicit export extern final for friend goto if inline mutable namespace new noexcept not not_eq operator or or_eq override private protected public register reinterpret_cast requires return sizeof static static_assert static_cast struct switch template this thread_local throw try typedef typeid typename union using virtual volatile while xor xor_eq",
        types: "bool char char8_t char16_t char32_t double float int long short signed unsigned void wchar_t size_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t std string string_view vector map unordered_map optional variant span unique_ptr shared_ptr",
        constants: "true false NULL nullptr",
        type_after_keywords: "class struct enum union typename typedef concept new",

        line_comments: &["//"],
        block_comment: Some(("/*", "*/")),
        quotes: "\"'",
        string_escapes: true,
        custom_lead_bytes: b"#R",

        fn scan_custom(src: &str, pos: usize, line_start: bool, e: &mut Emitter<'_>) -> Option<usize> {
            match src.as_bytes()[pos] {
                b'#' if line_start => scan_c_preprocessor(src, pos, cpp(), e),
                b'R' => try_cpp_raw_string(src, pos, e),
                _ => None,
            }
        }
    }
}

define_code_lang! {
    /// Returns the C# grammar.
    cs(aliases: &["csharp", "c#"]) {
        keywords: "abstract as async await base break case catch checked class const continue default delegate do else enum event explicit extern finally fixed for foreach get goto if implicit in interface internal is lock namespace new operator out override params private protected public readonly ref required return sealed set sizeof stackalloc static struct switch this throw try typeof unchecked unsafe using var virtual volatile when where while yield",
        types: "bool byte char decimal double float int long nint nuint object sbyte short string uint ulong ushort void dynamic Task List Dictionary",
        constants: "true false null",
        type_after_keywords: "class struct interface enum record new as is",

        line_comments: &["//"],
        block_comment: Some(("/*", "*/")),
        quotes: "\"'",
        string_escapes: true,
        custom_lead_bytes: b"#",

        fn scan_custom(src: &str, pos: usize, line_start: bool, e: &mut Emitter<'_>) -> Option<usize> {
            if line_start {
                scan_c_preprocessor(src, pos, cs(), e)
            } else {
                None
            }
        }
    }
}

define_code_lang! {
    /// Returns the Java grammar.
    java {
        keywords: "abstract assert break case catch class const continue default do else enum exports extends final finally for goto if implements import instanceof interface module native new non-sealed open opens package permits private protected public record requires return sealed static strictfp super switch synchronized this throw throws to transient transitive try uses var volatile when while with yield",
        types: "boolean byte char double float int long short void Boolean Byte Character Double Float Integer Long Short String Object List Map Set Optional",
        constants: "true false null",
        type_after_keywords: "class interface enum record extends implements new instanceof",

        line_comments: &["//"],
        block_comment: Some(("/*", "*/")),
        quotes: "\"'",
        triple_quotes: true,
        string_escapes: true,
        ident_start_extra: "$",
        custom_lead_bytes: b"@",

        fn scan_custom(src: &str, pos: usize, _line_start: bool, e: &mut Emitter<'_>) -> Option<usize> {
            try_prefix_ident(src, pos, b"", TokenKind::Variable, e)
        }
    }
}

define_code_lang! {
    /// Returns the Kotlin grammar.
    kt(aliases: &["kotlin", "kts"]) {
        keywords: "abstract actual annotation as break by catch class companion const constructor continue crossinline data delegate do dynamic else enum expect external final finally for fun get if import in infix init inline inner interface internal is lateinit noinline object open operator out override package private protected public reified return sealed set super suspend tailrec this throw try typealias val var vararg when where while",
        types: "Any Boolean Byte Char Double Float Int Long Nothing Number Short String Unit Array List MutableList Map MutableMap Set Pair Result",
        constants: "true false null",
        type_after_keywords: "class interface object enum typealias as is",

        line_comments: &["//"],
        block_comment: Some(("/*", "*/")),
        nested_block_comments: true,
        quotes: "\"'",
        triple_quotes: true,
        string_escapes: true,
        interpolation: Some((Interpolation::DollarBrace, "\"")),
        custom_lead_bytes: b"@",

        fn scan_custom(src: &str, pos: usize, _line_start: bool, e: &mut Emitter<'_>) -> Option<usize> {
            try_prefix_ident(src, pos, b"", TokenKind::Variable, e)
        }
    }
}

define_code_lang! {
    /// Returns the Swift grammar.
    swift {
        keywords: "actor any as associatedtype async await break case catch class continue default defer do else enum extension fallthrough fileprivate final for func guard if import in init inout internal is isolated lazy let mutating nonisolated nonmutating open operator optional override private protocol public repeat required rethrows return self Self some static struct subscript super switch throw throws try typealias unowned var weak where while",
        types: "Any AnyObject Bool Character Double Float Int Int8 Int16 Int32 Int64 UInt String Void Array Dictionary Set Optional Result Never",
        constants: "true false nil",
        type_after_keywords: "class struct enum protocol extension typealias as is",

        line_comments: &["//"],
        block_comment: Some(("/*", "*/")),
        nested_block_comments: true,
        quotes: "\"'",
        triple_quotes: true,
        string_escapes: true,
        interpolation: Some((Interpolation::BackslashParen, "\"'")),
        type_after_arrow: true,
        custom_lead_bytes: b"@",

        fn scan_custom(src: &str, pos: usize, _line_start: bool, e: &mut Emitter<'_>) -> Option<usize> {
            try_prefix_ident(src, pos, b"", TokenKind::Variable, e)
        }
    }
}

define_code_lang! {
    /// Returns the Rust grammar.
    rs(aliases: &["rust"]) {
        keywords: "as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type union unsafe use where while yield",
        types: "bool char f32 f64 i8 i16 i32 i64 i128 isize str u8 u16 u32 u64 u128 usize Box Option Result String Vec Cow Arc Rc",
        constants: "true false None Some Ok Err",
        type_after_keywords: "struct enum trait type impl",

        line_comments: &["//"],
        block_comment: Some(("/*", "*/")),
        nested_block_comments: true,
        quotes: "\"",
        multiline_quotes: "\"",
        string_escapes: true,
        type_after_arrow: true,
        bang_macros: true,
        custom_lead_bytes: b"#rbc'",

        fn scan_custom(src: &str, pos: usize, _line_start: bool, e: &mut Emitter<'_>) -> Option<usize> {
            match src.as_bytes()[pos] {
                b'#' => try_rust_custom(src, pos, e),
                b'r' | b'b' | b'c' => try_rust_string(src, pos, e),
                b'\'' => scan_rust_lifetime_or_char(src, pos, e),
                _ => None,
            }
        }
    }
}

define_code_lang! {
    /// Returns the Zig grammar.
    zig {
        keywords: "addrspace align allowzero and anyframe anytype asm async await break callconv catch comptime const continue defer else enum errdefer error export extern fn for if inline linksection noalias noinline nosuspend or orelse packed pub resume return struct suspend switch test threadlocal try union unreachable usingnamespace var volatile while",
        types: "bool comptime_float comptime_int f16 f32 f64 f80 f128 i8 i16 i32 i64 i128 isize noreturn type u8 u16 u32 u64 u128 usize void anyerror",
        constants: "true false null undefined",

        line_comments: &["//"],
        quotes: "\"'",
        string_escapes: true,
        custom_lead_bytes: b"\\@",

        fn scan_custom(src: &str, pos: usize, _line_start: bool, e: &mut Emitter<'_>) -> Option<usize> {
            try_zig_custom(src, pos, e)
        }
    }
}

define_code_lang! {
    /// Returns the Dart grammar.
    dart {
        keywords: "abstract as assert async await base break case catch class const continue covariant default deferred do dynamic else enum export extends extension external factory final finally for get hide if implements import in interface is late library mixin new on operator part required rethrow return sealed set show static super switch sync this throw try typedef var void when while with yield",
        types: "bool double int num String Object List Map Set Future Stream Iterable dynamic Never",
        constants: "true false null",
        type_after_keywords: "class mixin enum interface extension typedef extends implements new as is",

        line_comments: &["//"],
        block_comment: Some(("/*", "*/")),
        nested_block_comments: true,
        quotes: "\"'",
        triple_quotes: true,
        string_escapes: true,
        interpolation: Some((Interpolation::DollarBrace, "\"'")),
        ident_start_extra: "$",
        custom_lead_bytes: b"@",

        fn scan_custom(src: &str, pos: usize, _line_start: bool, e: &mut Emitter<'_>) -> Option<usize> {
            try_prefix_ident(src, pos, b"", TokenKind::Variable, e)
        }
    }
}

define_code_lang! {
    /// Returns the PHP grammar.
    php {
        keywords: "abstract and array as break callable case catch class clone const continue declare default die do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile enum eval exit extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield",
        types: "bool float int iterable mixed never object string void self parent",
        constants: "true false null TRUE FALSE NULL",
        type_after_keywords: "class interface trait enum extends implements new instanceof",

        line_comments: &["//", "#"],
        block_comment: Some(("/*", "*/")),
        quotes: "\"'",
        multiline_quotes: "\"'",
        raw_quotes: "'",
        string_escapes: true,
        interpolation: Some((Interpolation::DollarBrace, "\"")),
        custom_lead_bytes: b"<?$",

        fn scan_custom(src: &str, pos: usize, _line_start: bool, e: &mut Emitter<'_>) -> Option<usize> {
            match src.as_bytes()[pos] {
                b'<' | b'?' => try_php_tag(src, pos, e),
                b'$' => try_prefix_ident(src, pos, b"", TokenKind::Variable, e),
                _ => None,
            }
        }
    }
}

define_code_lang! {
    /// Returns the SQL grammar.
    sql(aliases: &["postgres", "postgresql", "sqlite", "mysql"]) {
        keywords: "add all alter and any as asc begin between by case check column commit constraint create cross default delete desc distinct drop else end except exists explain foreign from full group having if in index inner insert intersect into is join key left like limit not nullif offset on or order outer primary recursive references returning right rollback select set table then to transaction truncate union unique update using values view when where with",
        types: "bigint binary bit blob boolean char clob date datetime decimal double float int integer json jsonb nchar numeric nvarchar real serial smallint text time timestamp uuid varbinary varchar",
        constants: "true false null",
        case_insensitive: true,

        line_comments: &["--", "#"],
        block_comment: Some(("/*", "*/")),
        quotes: "'\"",
        multiline_quotes: "'\"",
        raw_quotes: "'\"",
    }
}
