import { codeLang, cs, esc, lit, p, rule } from "../dsl/index.ts";

export default codeLang({
  name: "openscad",
  aliases: ["scad"],
  group: "systems",
  extensions: ["scad"],
  words: {
    keywords: "assert each echo else for function if include intersection_for let module use",
    constants: "true false undef PI",
    funcAfter: "module function",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [{ quote: '"', escape: esc.backslash("hex2", "u4", "u8") }],
  sigils: { prefixes: "$" },
  rules: [
    // Angle-bracketed include / use paths (`include <MCAD/boxes.scad>`, `use <utils.scad>`)
    rule(
      p.seq(
        p.choice("include", "use").emit("kwd"),
        p.span(cs.ws),
        p.seq("<", p.span(cs.not(">\n"), { min: 1 }), ">").emit("str"),
      ),
      { prevNot: cs.identCont },
    ),
    // Debug highlight modifier (`#cube(10);`)
    lit("#", "oper"),
  ],
});
