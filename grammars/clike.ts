import {
  CCBit,
  codeLang,
  escapeRule,
  type LangSpec,
  lit,
  type ModeDef,
  pat,
  patRule,
  prefixIdent,
  quoted,
  type RuleDef,
  spanToEol,
  tr,
} from "../tools/compiler/dsl/index.ts";

const CS_EXTRA_RULES: readonly RuleDef[] = [
  lit(['$@"', '@$"'], "str", tr.push("csInterpRaw")),
  lit(['$"'], "str", tr.push("csInterp")),
  patRule(
    { firstBytes: "@" },
    pat.token(
      pat.seq(
        pat.lit('@"'),
        pat.repeat(pat.choice(pat.spanNot('"', 1), pat.lit('""'))),
        pat.opt(pat.lit('"')),
      ),
      "str",
    ),
  ),
];

const CS_EXTRA_MODES: readonly ModeDef[] = [
  {
    name: "csInterp",
    defaultKind: "str",
    newlineTrans: tr.pop(),
    rules: [
      lit(['"'], "str", tr.pop()),
      lit(["{{", "}}"], "esc"),
      lit(["{"], "kwd", tr.push("interpExpr")),
      escapeRule("\\", "esc"),
    ],
  },
  {
    name: "csInterpRaw",
    defaultKind: "str",
    newlineTrans: tr.stay(),
    rules: [
      lit(['""'], "esc"),
      lit(['"'], "str", tr.pop()),
      lit(["{{", "}}"], "esc"),
      lit(["{"], "kwd", tr.push("interpExpr")),
    ],
  },
];

const CPP_EXTRA_RULES: readonly RuleDef[] = [
  patRule(
    { firstBytes: "R" },
    pat.seq(
      pat.mark(0),
      pat.lit('R"'),
      pat.capDelim(" \t\n\r\\()", 0, 16),
      pat.lit("("),
      pat.scanCapEnclosed(")", '"', 1, 2),
      pat.emit(0, 2, "str"),
    ),
  ),
];

const RUST_EXTRA_RULES: readonly RuleDef[] = [
  patRule(
    { firstBytes: "#" },
    pat.seq(
      pat.mark(0),
      pat.lit("#"),
      pat.opt(pat.lit("!")),
      pat.lit("["),
      pat.balanced("[", "]", 1, 2, { quotes: true }),
      pat.emit(0, 2, "var"),
    ),
  ),
  ...(["br", "cr", "r"] as const).map((pfx) =>
    patRule(
      { firstBytes: pfx[0]! },
      pat.seq(
        pat.mark(0),
        pat.lit(pfx),
        pat.capRun("#", 1),
        pat.lit('"'),
        pat.scanCapEnclosed('"', "", 1, 2),
        pat.emit(0, 2, "str"),
      ),
    ),
  ),
  ...(["br", "cr", "r"] as const).map((pfx) =>
    quoted('"', { prefix: pfx, emit: "str", multiline: true, raw: true }),
  ),
  ...(["b", "c"] as const).map((pfx) =>
    quoted('"', { prefix: pfx, emit: "str", multiline: true, escapes: true }),
  ),
  // Rust raw identifier (r#type, r#match) consumed as plain so keywords stay unhighlighted.
  patRule(
    { firstBytes: "r" },
    pat.seq(
      pat.lit("r#"),
      pat.cls(CCBit.IdentStart),
      pat.span(CCBit.IdentCont),
    ),
  ),
  // Rust byte char literal (b'a', b'\n').
  patRule(
    { firstBytes: "b" },
    pat.seq(
      pat.mark(0),
      pat.lit("b'"),
      pat.mark(1),
      pat.choice(
        pat.seq(
          pat.look(pat.lit("\\")),
          pat.scanEscape(),
          pat.mark(2),
          pat.lit("'"),
          pat.mark(3),
          pat.emit(0, 1, "str"),
          pat.emit(1, 2, "esc"),
          pat.emit(2, 3, "str"),
        ),
        pat.seq(
          pat.notLook(pat.bytes("'\n\\")),
          pat.anyUtf8(),
          pat.lit("'"),
          pat.mark(2),
          pat.emit(0, 2, "str"),
        ),
      ),
    ),
  ),
  // Rust char literal or lifetime ('a, 'static) in a single rule.
  patRule(
    { firstBytes: "'" },
    pat.seq(
      pat.mark(0),
      pat.lit("'"),
      pat.mark(1),
      pat.choice(
        pat.seq(
          pat.look(pat.lit("\\")),
          pat.scanEscape(),
          pat.mark(2),
          pat.lit("'"),
          pat.mark(3),
          pat.emit(0, 1, "str"),
          pat.emit(1, 2, "esc"),
          pat.emit(2, 3, "str"),
        ),
        pat.seq(
          pat.notLook(pat.bytes("'\n\\")),
          pat.anyUtf8(),
          pat.lit("'"),
          pat.mark(2),
          pat.emit(0, 2, "str"),
        ),
        pat.seq(
          pat.cls(CCBit.IdentStart),
          pat.span(CCBit.IdentCont),
          pat.mark(2),
          pat.emitTable(0, 2, 1, 2, 1, "type"),
        ),
      ),
    ),
  ),
  lit(["'"], "punct"),
];

const ZIG_EXTRA_RULES: readonly RuleDef[] = [
  spanToEol("\\\\", "str"),
  prefixIdent("@", { emit: "func" }),
];

const PHP_EXTRA_RULES: readonly RuleDef[] = [
  lit(["<?php", "<?=", "?>"], "kwd"),
];

export const CLIKE_LANGS: readonly LangSpec[] = [
  codeLang({
    name: "go",
    aliases: ["golang"],
    group: "clike",
    extensions: ["go"],
    keywords:
      "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var",
    types:
      "any bool byte comparable complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr",
    constants: "true false nil iota",
    typeAfterKeywords: "type",
    lineComments: ["//"],
    blockComment: ["/*", "*/"],
    quotes: "\"'`",
    multilineQuotes: "`",
    rawQuotes: "`",
    stringEscapes: true,
  }),
  codeLang({
    name: "c",
    aliases: ["h"],
    group: "clike",
    extensions: ["c", "h"],
    cPreproc: true,
    keywords:
      "alignas alignof auto break case const constexpr continue default do else enum extern for goto if inline register restrict return sizeof static static_assert struct switch thread_local typedef typeof union volatile while",
    types:
      "bool char double float int long short signed unsigned void size_t ssize_t ptrdiff_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t FILE",
    constants: "true false NULL nullptr",
    typeAfterKeywords: "struct enum union typedef",
    lineComments: ["//"],
    blockComment: ["/*", "*/"],
    quotes: "\"'",
    stringEscapes: true,
  }),
  codeLang({
    name: "cpp",
    aliases: ["c++", "cc", "cxx", "hpp"],
    group: "clike",
    extensions: ["cpp", "cc", "cxx", "hpp"],
    cPreproc: true,
    extraRules: CPP_EXTRA_RULES,
    keywords:
      "alignas alignof and and_eq asm auto bitand bitor break case catch class compl concept const consteval constexpr constinit const_cast continue co_await co_return co_yield decltype default delete do dynamic_cast else enum explicit export extern final for friend goto if inline mutable namespace new noexcept not not_eq operator or or_eq override private protected public register reinterpret_cast requires return sizeof static static_assert static_cast struct switch template this thread_local throw try typedef typeid typename union using virtual volatile while xor xor_eq",
    types:
      "bool char char8_t char16_t char32_t double float int long short signed unsigned void wchar_t size_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t std string string_view vector map unordered_map optional variant span unique_ptr shared_ptr",
    constants: "true false NULL nullptr",
    typeAfterKeywords: "class struct enum union typename typedef concept new",
    lineComments: ["//"],
    blockComment: ["/*", "*/"],
    quotes: "\"'",
    stringEscapes: true,
  }),
  codeLang({
    name: "cs",
    aliases: ["csharp", "c#"],
    group: "clike",
    extensions: ["cs"],
    cPreproc: true,
    extraRules: CS_EXTRA_RULES,
    extraModes: CS_EXTRA_MODES,
    keywords:
      "abstract as async await base break case catch checked class const continue default delegate do else enum event explicit extern finally fixed for foreach get goto if implicit in init interface internal is lock namespace new operator out override params private protected public readonly record ref required return sealed set sizeof stackalloc static struct switch this throw try typeof unchecked unsafe using var virtual volatile when where while yield",
    types:
      "bool byte char decimal double float int long nint nuint object sbyte short string uint ulong ushort void dynamic Task List Dictionary",
    constants: "true false null",
    typeAfterKeywords: "class struct interface enum record new as is",
    lineComments: ["//"],
    blockComment: ["/*", "*/"],
    quotes: "\"'",
    stringEscapes: true,
    interpolation: { kind: "brace", quotes: "" },
  }),
  codeLang({
    name: "java",
    group: "clike",
    extensions: ["java"],
    keywords:
      "abstract assert break case catch class const continue default do else enum exports extends final finally for goto if implements import instanceof interface module native new non-sealed open opens package permits private protected public record requires return sealed static strictfp super switch synchronized this throw throws to transient transitive try uses var volatile when while with yield",
    types:
      "boolean byte char double float int long short void Boolean Byte Character Double Float Integer Long Short String Object List Map Set Optional",
    constants: "true false null",
    typeAfterKeywords:
      "class interface enum record extends implements new instanceof",
    lineComments: ["//"],
    blockComment: ["/*", "*/"],
    quotes: "\"'",
    tripleQuotes: true,
    stringEscapes: true,
    identStartExtra: "$",
    prefixIdent: { prefixes: "@" },
  }),
  codeLang({
    name: "kt",
    aliases: ["kotlin", "kts"],
    group: "clike",
    extensions: ["kt", "kts"],
    keywords:
      "abstract actual annotation as break by catch class companion const constructor continue crossinline data delegate do dynamic else enum expect external final finally for fun get if import in infix init inline inner interface internal is lateinit noinline object open operator out override package private protected public reified return sealed set super suspend tailrec this throw try typealias val var vararg when where while",
    types:
      "Any Boolean Byte Char Double Float Int Long Nothing Number Short String Unit Array List MutableList Map MutableMap Set Pair Result",
    constants: "true false null",
    typeAfterKeywords: "class interface object enum typealias as is",
    lineComments: ["//"],
    blockComment: ["/*", "*/"],
    nestedBlockComments: true,
    quotes: "\"'",
    tripleQuotes: true,
    rawTripleQuotes: true,
    stringEscapes: true,
    interpolation: { kind: "dollarBrace", quotes: '"', bareDollarIdent: true },
    prefixIdent: { prefixes: "@" },
  }),
  codeLang({
    name: "swift",
    group: "clike",
    extensions: ["swift"],
    keywords:
      "actor any as associatedtype async await break case catch class continue default defer do else enum extension fallthrough fileprivate final for func guard if import in init inout internal is isolated lazy let mutating nonisolated nonmutating open operator optional override private protocol public repeat required rethrows return self Self some static struct subscript super switch throw throws try typealias unowned var weak where while",
    types:
      "Any AnyObject Bool Character Double Float Int Int8 Int16 Int32 Int64 UInt String Void Array Dictionary Set Optional Result Never",
    constants: "true false nil",
    typeAfterKeywords: "class struct enum protocol extension typealias as is",
    lineComments: ["//"],
    blockComment: ["/*", "*/"],
    nestedBlockComments: true,
    quotes: "\"'",
    tripleQuotes: true,
    stringEscapes: true,
    interpolation: { kind: "backslashParen", quotes: "\"'" },
    typeAfterArrow: true,
    prefixIdent: { prefixes: "@" },
  }),
  codeLang({
    name: "rs",
    aliases: ["rust"],
    group: "clike",
    extensions: ["rs"],
    extraTables: [{ groups: [["kwd", "static"]] }],
    extraRules: RUST_EXTRA_RULES,
    keywords:
      "as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type union unsafe use where while yield",
    types:
      "bool char f32 f64 i8 i16 i32 i64 i128 isize str u8 u16 u32 u64 u128 usize Box Option Result String Vec Cow Arc Rc",
    constants: "true false None Some Ok Err",
    typeAfterKeywords: "struct enum trait type impl",
    lineComments: ["//"],
    blockComment: ["/*", "*/"],
    nestedBlockComments: true,
    quotes: '"',
    multilineQuotes: '"',
    stringEscapes: true,
    typeAfterArrow: true,
    bangMacros: true,
  }),
  codeLang({
    name: "zig",
    group: "clike",
    extensions: ["zig"],
    extraRules: ZIG_EXTRA_RULES,
    keywords:
      "addrspace align allowzero and anyframe anytype asm async await break callconv catch comptime const continue defer else enum errdefer error export extern fn for if inline linksection noalias noinline nosuspend or orelse packed pub resume return struct suspend switch test threadlocal try union unreachable usingnamespace var volatile while",
    types:
      "bool comptime_float comptime_int f16 f32 f64 f80 f128 i8 i16 i32 i64 i128 isize noreturn type u8 u16 u32 u64 u128 usize void anyerror",
    constants: "true false null undefined",
    lineComments: ["//"],
    quotes: "\"'",
    stringEscapes: true,
  }),
  codeLang({
    name: "dart",
    group: "clike",
    extensions: ["dart"],
    keywords:
      "abstract as assert async await base break case catch class const continue covariant default deferred do dynamic else enum export extends extension external factory final finally for get hide if implements import in interface is late library mixin new on operator part required rethrow return sealed set show static super switch sync this throw try typedef var void when while with yield",
    types:
      "bool double int num String Object List Map Set Future Stream Iterable dynamic Never",
    constants: "true false null",
    typeAfterKeywords:
      "class mixin enum interface extension typedef extends implements new as is",
    lineComments: ["//"],
    blockComment: ["/*", "*/"],
    nestedBlockComments: true,
    quotes: "\"'",
    tripleQuotes: true,
    stringEscapes: true,
    interpolation: { kind: "dollarBrace", quotes: "\"'", bareDollarIdent: true },
    identStartExtra: "$",
    prefixIdent: { prefixes: "@" },
  }),
  codeLang({
    name: "php",
    group: "clike",
    extensions: ["php"],
    extraRules: PHP_EXTRA_RULES,
    keywords:
      "abstract and array as break callable case catch class clone const continue declare default die do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile enum eval exit extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield",
    types: "bool float int iterable mixed never object string void self parent",
    constants: "true false null TRUE FALSE NULL",
    typeAfterKeywords:
      "class interface trait enum extends implements new instanceof",
    lineComments: ["//", "#"],
    blockComment: ["/*", "*/"],
    quotes: "\"'",
    multilineQuotes: "\"'",
    rawQuotes: "'",
    stringEscapes: true,
    interpolation: { kind: "dollarBrace", quotes: '"' },
    prefixIdent: { prefixes: "$" },
  }),
  codeLang({
    name: "sql",
    aliases: ["postgres", "postgresql", "sqlite", "mysql"],
    group: "clike",
    extensions: ["sql"],
    keywords:
      "add all alter and any as asc begin between by case check column commit constraint create cross default delete desc distinct drop else end except exists explain foreign from full group having if in index inner insert intersect into is join key left like limit not nullif offset on or order outer primary recursive references returning right rollback select set table then to transaction truncate union unique update using values view when where with",
    types:
      "bigint binary bit blob boolean char clob date datetime decimal double float int integer json jsonb nchar numeric nvarchar real serial smallint text time timestamp uuid varbinary varchar",
    constants: "true false null",
    caseInsensitive: true,
    lineComments: ["--", "#"],
    blockComment: ["/*", "*/"],
    quotes: "'\"",
    multilineQuotes: "'\"",
    rawQuotes: "'\"",
  }),
  codeLang({
    name: "scala",
    aliases: ["sc"],
    group: "clike",
    extensions: ["scala", "sc"],
    keywords:
      "abstract case catch class def do else enum export extends final finally for forSome given if implicit import lazy match new object override package private protected return sealed super then this throw trait try type using val var while with yield",
    types:
      "Any AnyRef AnyVal Boolean Byte Char Double Float Int Long Nothing Null Short String Unit Option Some None Either Left Right List Seq Set Map Vector Future Try",
    constants: "true false null",
    typeAfterKeywords: "class trait object enum type extends with new",
    lineComments: ["//"],
    blockComment: ["/*", "*/"],
    nestedBlockComments: true,
    quotes: "\"'",
    tripleQuotes: true,
    rawTripleQuotes: true,
    stringEscapes: true,
    interpolation: { kind: "dollarBrace", quotes: '"', bareDollarIdent: true },
    prefixIdent: { prefixes: "@" },
  }),
  codeLang({
    name: "groovy",
    aliases: ["gradle"],
    group: "clike",
    extensions: ["groovy", "gradle"],
    keywords:
      "abstract as assert break case catch class const continue def default do else enum extends final finally for goto if implements import in instanceof interface native new non-sealed package permits private protected public record return sealed static strictfp super switch synchronized this throw throws trait transient try var volatile while yield",
    types:
      "boolean byte char double float int long short void Boolean Byte Character Double Float Integer Long Short String Object List Map Set Closure Range",
    constants: "true false null",
    typeAfterKeywords:
      "class interface trait enum record extends implements new instanceof",
    lineComments: ["//"],
    blockComment: ["/*", "*/"],
    quotes: "\"'",
    tripleQuotes: true,
    stringEscapes: true,
    interpolation: { kind: "dollarBrace", quotes: '"', bareDollarIdent: true },
    prefixIdent: { prefixes: "@" },
  }),
  codeLang({
    name: "glsl",
    aliases: ["vert", "frag"],
    group: "clike",
    extensions: ["glsl", "vert", "frag"],
    cPreproc: true,
    keywords:
      "attribute break case centroid const continue default discard do else flat for highp if in inout invariant layout lowp mediump noperspective out patch precise return sample smooth struct subroutine switch uniform varying volatile while",
    types:
      "void bool int uint float double vec2 vec3 vec4 dvec2 dvec3 dvec4 bvec2 bvec3 bvec4 ivec2 ivec3 ivec4 uvec2 uvec3 uvec4 mat2 mat3 mat4 mat2x2 mat2x3 mat2x4 mat3x2 mat3x3 mat3x4 mat4x2 mat4x3 mat4x4 sampler1D sampler2D sampler3D samplerCube sampler2DShadow samplerCubeShadow isampler2D usampler2D image2D",
    constants: "true false",
    typeAfterKeywords: "struct",
    lineComments: ["//"],
    blockComment: ["/*", "*/"],
    quotes: '"',
    stringEscapes: true,
  }),
  codeLang({
    name: "wgsl",
    group: "clike",
    extensions: ["wgsl"],
    keywords:
      "alias break case const const_assert continue continuing default diagnostic discard else enable fallthrough fn for if let loop override requires return struct switch var while",
    types:
      "bool f16 f32 i32 u32 vec2 vec3 vec4 vec2f vec3f vec4f vec2i vec3i vec4i vec2u vec3u vec4u mat2x2 mat2x3 mat2x4 mat3x2 mat3x3 mat3x4 mat4x2 mat4x3 mat4x4 mat2x2f mat3x3f mat4x4f array atomic ptr sampler sampler_comparison texture_1d texture_2d texture_2d_array texture_3d texture_cube texture_storage_2d",
    constants: "true false",
    typeAfterKeywords: "struct alias",
    lineComments: ["//"],
    blockComment: ["/*", "*/"],
    nestedBlockComments: true,
    quotes: '"',
    typeAfterArrow: true,
    prefixIdent: { prefixes: "@" },
  }),
  codeLang({
    name: "solidity",
    aliases: ["sol"],
    group: "clike",
    extensions: ["sol"],
    keywords:
      "abstract anonymous as assembly break calldata catch constant constructor continue contract delete do else emit enum error event external fallback for function if immutable import indexed interface internal is library mapping memory modifier new override payable pragma private public pure receive return returns revert storage struct super this throw try type unchecked using view virtual while",
    types:
      "address bool byte bytes bytes1 bytes2 bytes4 bytes8 bytes16 bytes20 bytes32 int int8 int16 int32 int64 int128 int256 string uint uint8 uint16 uint32 uint64 uint128 uint256 fixed ufixed",
    constants: "true false wei gwei ether seconds minutes hours days weeks",
    typeAfterKeywords:
      "contract interface library struct enum error event is new",
    lineComments: ["//"],
    blockComment: ["/*", "*/"],
    quotes: "\"'",
    stringEscapes: true,
  }),
  codeLang({
    name: "gleam",
    group: "clike",
    extensions: ["gleam"],
    keywords:
      "as assert case const echo else fn if import let opaque panic pub todo type use",
    types: "BitArray Bool Float Int List Nil Option Result String UtfCodepoint",
    constants: "True False Ok Error Some None Nil",
    typeAfterKeywords: "type",
    lineComments: ["//"],
    quotes: '"',
    multilineQuotes: '"',
    stringEscapes: true,
    typeAfterArrow: true,
    prefixIdent: { prefixes: "@" },
  }),
];
