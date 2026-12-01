import { codeLang, lit } from "../dsl/index.ts";

export default codeLang({
  name: "scala",
  aliases: ["sc"],
  group: "clike",
  extensions: ["scala", "sc"],
  interpExpr: "dollarBrace",
  extend: (g, { interpExpr }) => {
    const mkInterp = (name: string, close: string, multiline: boolean, backslashEscapes: boolean) =>
      g.interpString(name, {
        close,
        multiline,
        exprOpener: "${",
        exprMode: interpExpr,
        escLits: ["$$"],
        bareDollarIdent: true,
        backslashEscapes,
      });
    const interpTripleEsc = mkInterp("interpTripleEsc", '"""', true, true);
    const interpTripleRaw = mkInterp("interpTripleRaw", '"""', true, false);
    const interpSingleEsc = mkInterp("interpSingleEsc", '"', false, true);
    const interpSingleRaw = mkInterp("interpSingleRaw", '"', false, false);
    return [
      lit(['s"""', 'f"""'], "str", { trans: g.push(interpTripleEsc) }),
      lit('raw"""', "str", { trans: g.push(interpTripleRaw) }),
      lit(['s"', 'f"'], "str", { trans: g.push(interpSingleEsc) }),
      lit('raw"', "str", { trans: g.push(interpSingleRaw) }),
    ];
  },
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
    { quote: '"', triple: true, escape: "none" },
    { quote: '"', escape: "backslash" },
    { quote: "'", escape: "backslash" },
  ],
  sigils: { prefixes: "@" },
});
