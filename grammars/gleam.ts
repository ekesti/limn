import { codeLang, type LangSpec } from "../tools/compiler/dsl/index.ts";

const gleamLang: LangSpec = codeLang({
  name: "gleam",
  group: "clike",
  extensions: ["gleam"],
  keywords:
    "as assert case const echo else fn if import let opaque panic pub todo type use",
  types: "BitArray Bool Float Int List Nil Option Result String UtfCodepoint",
  constants: "True False Ok Error Some None Nil",
  typeAfterKeywords: "type",
  lineComments: ["//"],
  quotes: '"',
  multilineQuotes: '"',
  stringEscapes: true,
  typeAfterArrow: true,
  prefixIdent: { prefixes: "@" },
});

export default gleamLang;
