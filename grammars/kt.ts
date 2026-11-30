import { codeLang, type LangSpec } from "../tools/compiler/dsl/index.ts";

const ktLang: LangSpec = codeLang({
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
  tripleQuotes: '"',
  rawTripleQuotes: true,
  stringEscapes: true,
  interpolation: { kind: "dollarBrace", quotes: '"', bareDollarIdent: true },
  prefixIdent: { prefixes: "@" },
});

export default ktLang;
