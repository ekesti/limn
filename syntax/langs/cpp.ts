import {
  codeLang,
  type LangSpec,
  pat,
  patRule,
  type RuleDef,
} from "../dsl/compat-index.ts";

const CPP_EXTRA_RULES: readonly RuleDef[] = [
  patRule(
    { firstBytes: "R" },
    pat.token(
      pat.seq(
        pat.lit('R"'),
        pat.mark("delimStart"),
        pat.spanNot(" \t\n\r\\()", 0, 16),
        pat.mark("delimEnd"),
        pat.lit("("),
        pat.scanDelimClose("delimStart", "delimEnd", ")", '"'),
      ),
      "str",
    ),
  ),
];

const cppLang: LangSpec = codeLang({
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
});

export default cppLang;
