import { codeLang, type LangSpec } from "../tools/compiler/dsl/index.ts";

const dartLang: LangSpec = codeLang({
  name: "dart",
  group: "clike",
  extensions: ["dart"],
  keywords:
    "abstract as assert async await base break case catch class const continue covariant default deferred do dynamic else enum export extends extension external factory final finally for get hide if implements import in interface is late library mixin new on operator part required rethrow return sealed set show static super switch sync this throw try typedef var void when while with yield",
  types:
    "bool double int num String Object List Map Set Future Stream Iterable dynamic Never",
  constants: "true false null",
  typeAfterKeywords:
    "class mixin enum interface extension typedef extends implements new as is",
  lineComments: ["//"],
  blockComment: ["/*", "*/"],
  nestedBlockComments: true,
  quotes: "\"'",
  tripleQuotes: "\"'",
  stringEscapes: true,
  interpolation: { kind: "dollarBrace", quotes: "\"'", bareDollarIdent: true },
  identStartExtra: "$",
  prefixIdent: { prefixes: "@" },
});

export default dartLang;
