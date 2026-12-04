import { esc, BACKTICK_IDENT, codeLang, p } from "../dsl/index.ts";

const ktInterp = { open: "${", bareDollar: true } as const;

export default codeLang({
  name: "kt",
  aliases: ["kotlin", "kts"],
  group: "app",
  extensions: ["kt", "kts"],
  words: {
    keywords:
      "abstract as break catch class continue do else finally for fun if in interface is object package return super this throw try typealias val var when while",
    softKeywords:
      "actual annotation by companion const constructor crossinline data delegate dynamic enum expect external final get import infix init inline inner internal lateinit noinline open operator out override private protected public reified sealed set suspend tailrec vararg where",
    softKeywordKeepBefore: "(",
    types:
      "Any Boolean Byte Char Double Float Int Long Nothing Number Short String Unit Array List MutableList Map MutableMap Set Pair Result",
    constants: "true false null",
    typeAfter: "class interface object enum typealias as is",
    funcAfter: "fun",
    varAfter: "val var",
    rawIdent: BACKTICK_IDENT,
    genericCall: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true },
  strings: [
    { quote: '"', triple: true, escape: esc.none, interp: ktInterp },
    { quote: '"', escape: esc.backslash("u4"), interp: ktInterp },
    { quote: "'", escape: esc.backslash("u4") },
  ],
  numberSuffix: p.choice("uL", "UL", "u", "U", "L", "f", "F"),
  sigils: { prefixes: "@" },
});
