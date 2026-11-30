import { codeLang, type LangSpec } from "../tools/compiler/dsl/index.ts";

const scalaLang: LangSpec = codeLang({
  name: "scala",
  aliases: ["sc"],
  group: "clike",
  extensions: ["scala", "sc"],
  keywords:
    "abstract case catch class def do else enum export extends final finally for forSome given if implicit import lazy match new object override package private protected return sealed super then this throw trait try type using val var while with yield",
  types:
    "Any AnyRef AnyVal Boolean Byte Char Double Float Int Long Nothing Null Short String Unit Option Some None Either Left Right List Seq Set Map Vector Future Try",
  constants: "true false null",
  typeAfterKeywords: "class trait object enum type extends with new",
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

export default scalaLang;
