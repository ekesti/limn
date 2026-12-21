import { codeLang, cs, cStyleDeclTypes, esc, hexFloat, lit, p, strSpec } from "../dsl/index.ts";

const javaEsc = esc.backslash("u4", "oct3");

export default codeLang({
  name: "java",
  group: "app",
  extensions: ["java"],
  afterDotKeywords: "class this super",
  rules: (g, ctx) => {
    cStyleDeclTypes(g, ctx, {
      start: cs.identStart.union("$"),
      cont: cs.identCont.union("$"),
      arrays: true,
      variadic: true,
      nonDeclNext: ["instanceof", "when"],
    });
    return [
      lit("non-sealed", "kwd", { nextIn: cs.allWs }),
      hexFloat({ sep: "_", suffix: "fFdD" }),
    ];
  },
  words: {
    keywords:
      "abstract assert break case catch class const continue default do else enum extends final finally for goto if implements import instanceof interface native new non-sealed package private protected public return static strictfp super switch synchronized this throw throws transient try volatile while",
    softKeywords:
      "exports module open opens permits record requires sealed to transitive uses var when with yield",
    softKeywordKeepBefore: "(",
    types:
      "boolean byte char double float int long short void Boolean Byte Character Double Float Integer Long Short String Object List Map Set Optional",
    constants: "true false null",
    typeAfter: "class interface enum record new instanceof",
    typeListAfter: "extends implements throws permits",
    typePathSep: ".",
    typeParams: "<>",
    varAfter: "var",
    start: cs.identStart.union("$"),
    cont: cs.identCont.union("$"),
    camelType: true,
  },
  comments: { line: "//", block: ["/*", "*/"], doc: "doc-javadoc" },
  strings: [
    strSpec('"').withTriple().escape(javaEsc),
    strSpec("'").escape(javaEsc),
  ],
  numberSuffix: p.char(cs.of("lLfFdD")),
  sigils: { prefixes: "@" },
});
