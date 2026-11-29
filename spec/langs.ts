export type LangGroup =
  "clike" | "data" | "js" | "markup" | "scripting" | "shell";

export interface LangMeta {
  readonly name: string;
  readonly group: LangGroup;
  readonly filenames?: readonly string[];
  readonly extensions?: readonly string[];
}

export type InterpolationKind = "dollarBrace" | "hashBrace" | "backslashParen";

export interface StringInterpolationSpec {
  readonly kind: InterpolationKind;
  readonly quotes: string;
}

export interface PrefixIdentSpec {
  readonly prefixes: string;
  readonly contExtra?: string;
}

export interface CodeLangSpec extends LangMeta {
  readonly aliases?: readonly string[];
  readonly hasCustomHook?: boolean;
  readonly keywords?: string;
  readonly types?: string;
  readonly constants?: string;
  readonly typeAfterKeywords?: string;
  readonly caseInsensitive?: boolean;
  readonly lineComments?: readonly string[];
  readonly blockComment?: readonly [string, string];
  readonly nestedBlockComments?: boolean;
  readonly quotes?: string;
  readonly multilineQuotes?: string;
  readonly rawQuotes?: string;
  readonly tripleQuotes?: boolean;
  readonly stringEscapes?: boolean;
  readonly interpolation?: StringInterpolationSpec;
  readonly typeAfterArrow?: boolean;
  readonly bangMacros?: boolean;
  readonly identStartExtra?: string;
  readonly identContExtra?: string;
  readonly prefixIdent?: PrefixIdentSpec;
}

export const CODE_LANGS: readonly CodeLangSpec[] = [
  {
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
  },
  {
    name: "c",
    aliases: ["h"],
    group: "clike",
    extensions: ["c", "h"],
    hasCustomHook: true,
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
  },
  {
    name: "cpp",
    aliases: ["c++", "cc", "cxx", "hpp"],
    group: "clike",
    extensions: ["cpp", "cc", "cxx", "hpp"],
    hasCustomHook: true,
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
  },
  {
    name: "cs",
    aliases: ["csharp", "c#"],
    group: "clike",
    extensions: ["cs"],
    hasCustomHook: true,
    keywords:
      "abstract as async await base break case catch checked class const continue default delegate do else enum event explicit extern finally fixed for foreach get goto if implicit in interface internal is lock namespace new operator out override params private protected public readonly ref required return sealed set sizeof stackalloc static struct switch this throw try typeof unchecked unsafe using var virtual volatile when where while yield",
    types:
      "bool byte char decimal double float int long nint nuint object sbyte short string uint ulong ushort void dynamic Task List Dictionary",
    constants: "true false null",
    typeAfterKeywords: "class struct interface enum record new as is",
    lineComments: ["//"],
    blockComment: ["/*", "*/"],
    quotes: "\"'",
    stringEscapes: true,
  },
  {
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
  },
  {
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
    stringEscapes: true,
    interpolation: { kind: "dollarBrace", quotes: '"' },
    prefixIdent: { prefixes: "@" },
  },
  {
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
  },
  {
    name: "rs",
    aliases: ["rust"],
    group: "clike",
    extensions: ["rs"],
    hasCustomHook: true,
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
  },
  {
    name: "zig",
    group: "clike",
    extensions: ["zig"],
    hasCustomHook: true,
    keywords:
      "addrspace align allowzero and anyframe anytype asm async await break callconv catch comptime const continue defer else enum errdefer error export extern fn for if inline linksection noalias noinline nosuspend or orelse packed pub resume return struct suspend switch test threadlocal try union unreachable usingnamespace var volatile while",
    types:
      "bool comptime_float comptime_int f16 f32 f64 f80 f128 i8 i16 i32 i64 i128 isize noreturn type u8 u16 u32 u64 u128 usize void anyerror",
    constants: "true false null undefined",
    lineComments: ["//"],
    quotes: "\"'",
    stringEscapes: true,
  },
  {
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
    interpolation: { kind: "dollarBrace", quotes: "\"'" },
    identStartExtra: "$",
    prefixIdent: { prefixes: "@" },
  },
  {
    name: "php",
    group: "clike",
    extensions: ["php"],
    hasCustomHook: true,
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
  },
  {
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
  },
  {
    name: "rb",
    aliases: ["ruby"],
    group: "scripting",
    extensions: ["rb"],
    hasCustomHook: true,
    keywords:
      "BEGIN END alias and begin break case class def defined? do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield require require_relative attr_reader attr_writer attr_accessor include extend prepend raise",
    constants: "true false nil self __FILE__ __LINE__ __ENCODING__",
    typeAfterKeywords: "class module",
    lineComments: ["#"],
    quotes: "\"'",
    multilineQuotes: "\"'",
    rawQuotes: "'",
    stringEscapes: true,
    interpolation: { kind: "hashBrace", quotes: '"' },
    identContExtra: "?!",
    prefixIdent: { prefixes: "$@", contExtra: "?!" },
  },
  {
    name: "lua",
    group: "scripting",
    extensions: ["lua"],
    hasCustomHook: true,
    keywords:
      "and break do else elseif end for function goto if in local not or repeat return then until while",
    constants: "true false nil",
    lineComments: ["--"],
    quotes: "\"'",
    stringEscapes: true,
  },
  {
    name: "nix",
    group: "scripting",
    extensions: ["nix"],
    hasCustomHook: true,
    keywords: "assert else if import in inherit let or rec then with",
    constants: "true false null",
    lineComments: ["#"],
    blockComment: ["/*", "*/"],
    quotes: '"',
    multilineQuotes: '"',
    stringEscapes: true,
    interpolation: { kind: "dollarBrace", quotes: '"' },
    identContExtra: "-'",
  },
  {
    name: "graphql",
    aliases: ["gql"],
    group: "data",
    extensions: ["graphql", "gql"],
    keywords:
      "directive enum extend fragment implements input interface mutation on query repeatable schema subscription type union",
    types: "Boolean Float ID Int String",
    constants: "true false null",
    typeAfterKeywords: "type interface input enum union implements",
    lineComments: ["#"],
    quotes: '"',
    tripleQuotes: true,
    stringEscapes: true,
    prefixIdent: { prefixes: "$@" },
  },
  {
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
    stringEscapes: true,
    interpolation: { kind: "dollarBrace", quotes: '"' },
    prefixIdent: { prefixes: "@" },
  },
  {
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
    interpolation: { kind: "dollarBrace", quotes: '"' },
    prefixIdent: { prefixes: "@" },
  },
  {
    name: "glsl",
    aliases: ["vert", "frag"],
    group: "clike",
    extensions: ["glsl", "vert", "frag"],
    hasCustomHook: true,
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
  },
  {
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
  },
  {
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
  },
  {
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
  },
  {
    name: "proto",
    aliases: ["protobuf"],
    group: "data",
    extensions: ["proto"],
    keywords:
      "edition enum export extend extensions import map message oneof option optional package public repeated required reserved returns rpc service stream syntax to weak",
    types:
      "bool bytes double fixed32 fixed64 float int32 int64 sfixed32 sfixed64 sint32 sint64 string uint32 uint64",
    constants: "true false",
    typeAfterKeywords: "message enum service extend oneof",
    lineComments: ["//"],
    blockComment: ["/*", "*/"],
    quotes: "\"'",
    stringEscapes: true,
  },
  {
    name: "hcl",
    aliases: ["terraform", "tf"],
    group: "data",
    extensions: ["hcl", "tf"],
    keywords:
      "check data dynamic else for if in import locals module moved output provider removed resource terraform variable",
    types: "any bool list map number object set string tuple",
    constants: "true false null",
    lineComments: ["#", "//"],
    blockComment: ["/*", "*/"],
    quotes: '"',
    stringEscapes: true,
    interpolation: { kind: "dollarBrace", quotes: '"' },
    identContExtra: "-",
  },
  {
    name: "prisma",
    group: "data",
    extensions: ["prisma"],
    keywords: "datasource enum generator model type view",
    types:
      "BigInt Boolean Bytes DateTime Decimal Float Int Json String Unsupported",
    constants: "true false null",
    typeAfterKeywords: "model enum type view datasource generator",
    lineComments: ["//"],
    blockComment: ["/*", "*/"],
    quotes: '"',
    stringEscapes: true,
    prefixIdent: { prefixes: "@" },
  },
  {
    name: "cmake",
    group: "data",
    filenames: ["cmakelists.txt"],
    extensions: ["cmake"],
    keywords:
      "add_compile_definitions add_compile_options add_custom_command add_custom_target add_definitions add_dependencies add_executable add_library add_link_options add_subdirectory add_test block break cmake_minimum_required cmake_policy configure_file continue else elseif endblock endforeach endfunction endif endmacro endwhile execute_process fetchcontent_declare fetchcontent_makeavailable file find_library find_package find_path find_program foreach function get_property if include include_directories install list macro mark_as_advanced math message option project return set set_property set_target_properties string target_compile_definitions target_compile_features target_compile_options target_include_directories target_link_directories target_link_libraries target_link_options target_sources unset while",
    constants:
      "ON OFF TRUE FALSE YES NO NOTFOUND PUBLIC PRIVATE INTERFACE STATIC SHARED MODULE OBJECT IMPORTED REQUIRED QUIET CONFIG",
    caseInsensitive: true,
    lineComments: ["#"],
    quotes: '"',
    multilineQuotes: '"',
    stringEscapes: true,
    prefixIdent: { prefixes: "$" },
  },
  {
    name: "nginx",
    aliases: ["nginxconf"],
    group: "data",
    extensions: ["nginx"],
    keywords:
      "access_log add_header alias auth_basic autoindex client_max_body_size default_type deny error_log error_page events expires fastcgi_pass fastcgi_param gzip gzip_types http if include index keepalive_timeout limit_req limit_req_zone listen location log_format map pid proxy_buffering proxy_cache proxy_http_version proxy_pass proxy_read_timeout proxy_redirect proxy_set_header return rewrite root sendfile server server_name set ssl_certificate ssl_certificate_key ssl_ciphers ssl_protocols tcp_nodelay tcp_nopush try_files types upstream user worker_connections worker_processes",
    constants: "on off permanent redirect last break",
    lineComments: ["#"],
    quotes: "\"'",
    stringEscapes: true,
    prefixIdent: { prefixes: "$" },
  },
  {
    name: "r",
    group: "scripting",
    extensions: ["r"],
    keywords:
      "break else for function if in next repeat return while library require source stop warning message",
    types:
      "character complex data.frame factor integer list logical matrix numeric vector",
    constants:
      "TRUE FALSE NULL NA NaN Inf NA_integer_ NA_real_ NA_complex_ NA_character_",
    lineComments: ["#"],
    quotes: "\"'",
    multilineQuotes: "\"'",
    stringEscapes: true,
  },
];

/** Handwritten in every implementation */
export const CUSTOM_LANGS: readonly LangMeta[] = [
  { name: "asm", group: "shell", extensions: ["asm", "s", "nasm"] },
  { name: "astro", group: "markup", extensions: ["astro"] },
  { name: "bash", group: "shell", extensions: ["sh", "bash", "zsh", "fish"] },
  { name: "bat", group: "shell", extensions: ["bat", "cmd"] },
  { name: "css", group: "markup", extensions: ["css"] },
  { name: "diff", group: "shell", extensions: ["diff", "patch"] },
  { name: "docker", group: "shell", filenames: ["dockerfile"] },
  { name: "html", group: "markup", extensions: ["html", "htm"] },
  { name: "http", group: "shell", extensions: ["http"] },
  { name: "ini", group: "data", extensions: ["ini", "conf", "env"] },
  { name: "js", group: "js", extensions: ["js", "mjs", "cjs"] },
  { name: "json", group: "data", extensions: ["json", "jsonc", "json5"] },
  { name: "jsx", group: "js", extensions: ["jsx"] },
  { name: "log", group: "shell", extensions: ["log"] },
  { name: "make", group: "shell", filenames: ["makefile", "gnumakefile"] },
  { name: "md", group: "markup", extensions: ["md", "markdown"] },
  { name: "mermaid", group: "markup", extensions: ["mermaid", "mmd"] },
  { name: "plain", group: "shell" },
  { name: "powershell", group: "shell", extensions: ["ps1", "pwsh"] },
  { name: "py", group: "scripting", extensions: ["py"] },
  { name: "regex", group: "shell" },
  { name: "scss", group: "markup", extensions: ["scss", "sass", "less"] },
  { name: "svelte", group: "markup", extensions: ["svelte"] },
  { name: "tex", group: "markup", extensions: ["tex", "latex"] },
  { name: "toml", group: "data", extensions: ["toml"] },
  { name: "ts", group: "js", extensions: ["ts", "mts", "cts"] },
  { name: "tsx", group: "js", extensions: ["tsx"] },
  { name: "typst", group: "markup", extensions: ["typ", "typst"] },
  { name: "vue", group: "markup", extensions: ["vue"] },
  { name: "xml", group: "markup", extensions: ["xml", "svg"] },
  { name: "yaml", group: "data", extensions: ["yaml", "yml"] },
];

export const ALL_LANGS: readonly LangMeta[] = [
  ...CODE_LANGS,
  ...CUSTOM_LANGS,
].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
