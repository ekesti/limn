import { codeLang, cs, hexFloat, p } from "../dsl/index.ts";

export default codeLang({
  name: "java",
  group: "clike",
  extensions: ["java"],
  rules: [hexFloat({ sep: "_", suffix: "fFdD" })],
  words: {
    keywords:
      "abstract assert break case catch class const continue default do else enum exports extends final finally for goto if implements import instanceof interface module native new non-sealed open opens package permits private protected public record requires return sealed static strictfp super switch synchronized this throw throws to transient transitive try uses var volatile when while with yield",
    types:
      "boolean byte char double float int long short void Boolean Byte Character Double Float Integer Long Short String Object List Map Set Optional",
    constants: "true false null",
    typeAfter: "class interface enum record extends implements new instanceof",
    start: cs.identStart.union("$"),
    cont: cs.identCont.union("$"),
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    { quote: '"', triple: true, escape: "backslash" },
    { quote: '"', escape: "backslash" },
    { quote: "'", escape: "backslash" },
  ],
  numberSuffix: p.char(cs.of("lLfFdD")),
  sigils: { prefixes: "@" },
});
