import { codeLang, p, string } from "../dsl/index.ts";

const ktInterp = { open: "${", bareDollar: true } as const;

export default codeLang({
  name: "kt",
  aliases: ["kotlin", "kts"],
  group: "clike",
  extensions: ["kt", "kts"],
  rules: [string("`", { emit: "plain" })],
  words: {
    keywords:
      "abstract actual annotation as break by catch class companion const constructor continue crossinline data delegate do dynamic else enum expect external final finally for fun get if import in infix init inline inner interface internal is lateinit noinline object open operator out override package private protected public reified return sealed set super suspend tailrec this throw try typealias val var vararg when where while",
    types:
      "Any Boolean Byte Char Double Float Int Long Nothing Number Short String Unit Array List MutableList Map MutableMap Set Pair Result",
    constants: "true false null",
    typeAfter: "class interface object enum typealias as is",
    funcAfter: "fun",
    genericCall: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true },
  strings: [
    { quote: '"', triple: true, escape: "none", interp: ktInterp },
    { quote: '"', escape: "backslash", interp: ktInterp },
    { quote: "'", escape: "backslash" },
  ],
  numberSuffix: p.choice("uL", "UL", "u", "U", "L", "f", "F"),
  sigils: { prefixes: "@" },
});
