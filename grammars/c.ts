import { codeLang, type LangSpec } from "../tools/compiler/dsl/index.ts";

const cLang: LangSpec = codeLang({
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
});

export default cLang;
