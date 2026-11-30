import { codeLang, type LangSpec } from "../tools/compiler/dsl/index.ts";

const groovyLang: LangSpec = codeLang({
  name: "groovy",
  aliases: ["gradle"],
  group: "clike",
  extensions: ["groovy", "gradle"],
  keywords:
    "abstract as assert break case catch class const continue def default do else enum extends final finally for goto if implements import in instanceof interface native new non-sealed package permits private protected public record return sealed static strictfp super switch synchronized this throw throws trait transient try var volatile while yield",
  types:
    "boolean byte char double float int long short void Boolean Byte Character Double Float Integer Long Short String Object List Map Set Closure Range",
  constants: "true false null",
  typeAfterKeywords:
    "class interface trait enum record extends implements new instanceof",
  lineComments: ["//"],
  blockComment: ["/*", "*/"],
  quotes: "\"'",
  tripleQuotes: "\"'",
  stringEscapes: true,
  interpolation: { kind: "dollarBrace", quotes: '"', bareDollarIdent: true },
  prefixIdent: { prefixes: "@" },
});

export default groovyLang;
