import {
  codeLang,
  cs,
  esc,
  p,
  rule,
  sigilIdent,
  strSpec,
} from "../dsl/index.ts";

export default codeLang({
  name: "smithy",
  group: "data",
  extensions: ["smithy"],
  rules: [
    rule(
      p.seq(
        p.seq("$", p.ident(cs.identStart, cs.identCont)).emit("kwd"),
        p.look(p.seq(p.span(cs.ws), ":")),
      ),
    ),
    sigilIdent("$", { emit: "prop" }),
    sigilIdent("@", { cont: cs.identCont.union("#."), emit: "kwd" }),
  ],
  words: {
    keywords:
      "apply blob boolean byte document double enum float for intEnum integer list long map metadata mixin mixins namespace operation resource service set short string structure timestamp union use with",
    constants: "true false null",
    typeAfter:
      "structure union enum intEnum service resource operation mixin list map set for with",
    checks: [
      {
        when: "onFallback",
        match: p.seq(p.span(cs.ws), ":"),
        emit: "prop",
        noSpace: true,
      },
    ],
  },
  comments: { line: ["///", "//"] },
  strings: [strSpec('"').withTriple().escape(esc.backslash("u4"))],
});
