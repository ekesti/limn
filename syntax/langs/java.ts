import { esc, codeLang, cs, hexFloat, p } from "../dsl/index.ts";

export default codeLang({
  name: "java",
  group: "app",
  extensions: ["java"],
  afterDotKeywords: "class this super",
  rules: [hexFloat({ sep: "_", suffix: "fFdD" })],
  words: {
    keywords:
      "abstract assert break case catch class const continue default do else enum extends final finally for goto if implements import instanceof interface native new non-sealed package private protected public return static strictfp super switch synchronized this throw throws transient try volatile while",
    softKeywords:
      "exports module open opens permits record requires sealed to transitive uses var when with yield",
    softKeywordKeepBefore: "(",
    types:
      "boolean byte char double float int long short void Boolean Byte Character Double Float Integer Long Short String Object List Map Set Optional",
    constants: "true false null",
    typeAfter: "class interface enum record extends implements new instanceof",
    varAfter: "var",
    start: cs.identStart.union("$"),
    cont: cs.identCont.union("$"),
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    { quote: '"', triple: true, escape: esc.backslash("u4", "oct3") },
    { quote: '"', escape: esc.backslash("u4", "oct3") },
    { quote: "'", escape: esc.backslash("u4", "oct3") },
  ],
  numberSuffix: p.char(cs.of("lLfFdD")),
  sigils: { prefixes: "@" },
});
