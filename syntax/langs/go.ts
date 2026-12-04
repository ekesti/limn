import { codeLang, esc, hexFloat, lit, strSpec } from "../dsl/index.ts";

export default codeLang({
  name: "go",
  aliases: ["golang"],
  group: "systems",
  extensions: ["go"],
  rules: [lit(":=", "oper"), hexFloat({ sep: "_", suffix: "i" })],
  words: {
    keywords:
      "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var",
    types:
      "any bool byte comparable complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr",
    constants: "true false nil iota",
    typeAfter: "type",
    typeModifiers: "chan",
    typePrefixRules: [lit("*", "oper")],
    funcAfter: "func",
    varAfter: "var",
    genericCall: "[]",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    strSpec('"', "'").escape(esc.backslash("hex2", "u4", "u8", "oct3")),
    strSpec("`").multiline(),
  ],
  numberSuffix: "i",
});
