import { esc, BACKTICK_IDENT, codeLang, cs, p } from "../dsl/index.ts";

const scalaInterp = { open: "${", bareDollar: true } as const;

export default codeLang({
  name: "scala",
  aliases: ["sc"],
  group: "app",
  extensions: ["scala", "sc"],
  words: {
    keywords:
      "abstract case catch class def do else extends final finally for forSome if implicit import lazy match new object override package private protected return sealed super then this throw trait try type val var while with yield",
    softKeywords: "enum export given using",
    types:
      "Any AnyRef AnyVal Boolean Byte Char Double Float Int Long Nothing Null Short String Unit Option Some None Either Left Right List Seq Set Map Vector Future Try",
    constants: "true false null",
    typeAfter: "class trait object enum type extends with new",
    funcAfter: "def",
    varAfter: "val var",
    rawIdent: BACKTICK_IDENT,
    genericCall: "[]",
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true },
  strings: [
    {
      quote: '"',
      triple: true,
      prefix: ["s", "f"],
      escape: esc.backslash("u4", "oct3"),
      interp: scalaInterp,
      escLits: ["$$"],
    },
    {
      quote: '"',
      triple: true,
      prefix: "raw",
      escape: esc.none,
      interp: scalaInterp,
      escLits: ["$$"],
    },
    {
      quote: '"',
      prefix: ["s", "f"],
      escape: esc.backslash("u4", "oct3"),
      interp: scalaInterp,
      escLits: ["$$"],
    },
    {
      quote: '"',
      prefix: "raw",
      escape: esc.none,
      interp: scalaInterp,
      escLits: ["$$"],
    },
    { quote: '"', triple: true, escape: esc.none },
    { quote: '"', escape: esc.backslash("u4", "oct3") },
    { quote: "'", escape: esc.backslash("u4", "oct3") },
  ],
  numberSuffix: p.char(cs.of("lLfFdD")),
  sigils: { prefixes: "@" },
});
