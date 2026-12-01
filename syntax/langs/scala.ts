import { codeLang, cs, p, string } from "../dsl/index.ts";

const scalaInterp = { open: "${", bareDollar: true } as const;

export default codeLang({
  name: "scala",
  aliases: ["sc"],
  group: "clike",
  extensions: ["scala", "sc"],
  rules: [string("`", { emit: "plain" })],
  words: {
    keywords:
      "abstract case catch class def do else enum export extends final finally for forSome given if implicit import lazy match new object override package private protected return sealed super then this throw trait try type using val var while with yield",
    types:
      "Any AnyRef AnyVal Boolean Byte Char Double Float Int Long Nothing Null Short String Unit Option Some None Either Left Right List Seq Set Map Vector Future Try",
    constants: "true false null",
    typeAfter: "class trait object enum type extends with new",
    funcAfter: "def",
    genericCall: "[]",
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true },
  strings: [
    {
      quote: '"',
      triple: true,
      prefix: ["s", "f"],
      escape: "backslash",
      interp: scalaInterp,
      escLits: ["$$"],
    },
    {
      quote: '"',
      triple: true,
      prefix: "raw",
      escape: "none",
      interp: scalaInterp,
      escLits: ["$$"],
    },
    {
      quote: '"',
      prefix: ["s", "f"],
      escape: "backslash",
      interp: scalaInterp,
      escLits: ["$$"],
    },
    {
      quote: '"',
      prefix: "raw",
      escape: "none",
      interp: scalaInterp,
      escLits: ["$$"],
    },
    { quote: '"', triple: true, escape: "none" },
    { quote: '"', escape: "backslash" },
    { quote: "'", escape: "backslash" },
  ],
  numberSuffix: p.char(cs.of("lLfFdD")),
  sigils: { prefixes: "@" },
});
