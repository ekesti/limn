import { codeLang, type LangSpec } from "../tools/compiler/dsl/index.ts";

const javaLang: LangSpec = codeLang({
  name: "java",
  group: "clike",
  extensions: ["java"],
  keywords:
    "abstract assert break case catch class const continue default do else enum exports extends final finally for goto if implements import instanceof interface module native new non-sealed open opens package permits private protected public record requires return sealed static strictfp super switch synchronized this throw throws to transient transitive try uses var volatile when while with yield",
  types:
    "boolean byte char double float int long short void Boolean Byte Character Double Float Integer Long Short String Object List Map Set Optional",
  constants: "true false null",
  typeAfterKeywords:
    "class interface enum record extends implements new instanceof",
  lineComments: ["//"],
  blockComment: ["/*", "*/"],
  quotes: "\"'",
  tripleQuotes: '"',
  stringEscapes: true,
  identStartExtra: "$",
  prefixIdent: { prefixes: "@" },
});

export default javaLang;
