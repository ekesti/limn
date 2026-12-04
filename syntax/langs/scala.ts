import { BACKTICK_IDENT, codeLang, cs, esc, interp, p, strSpec } from "../dsl/index.ts";

const scalaEsc = esc.backslash("u4", "oct3");
const scalaInterp = strSpec('"').withTriple().interp(interp.dollar()).escLits("$$");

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
    scalaInterp.prefix(["s", "f"]).escape(scalaEsc),
    scalaInterp.prefix("raw"),
    strSpec('"').triple(),
    strSpec('"', "'").escape(scalaEsc),
  ],
  numberSuffix: p.char(cs.of("lLfFdD")),
  sigils: { prefixes: "@" },
});
