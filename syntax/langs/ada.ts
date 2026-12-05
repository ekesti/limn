import { esc, codeLang, cs, lit, p, rule, sigilIdent } from "../dsl/index.ts";

export default codeLang({
  name: "ada",
  aliases: ["adb", "ads"],
  group: "systems",
  extensions: ["adb", "ads", "ada"],
  afterDotKeywords: "all",
  words: {
    foldCase: true,
    keywords:
      "abort abs abstract accept access aliased all and array at begin body case constant declare delay delta digits do else elsif end entry exception exit for function generic goto if in interface is limited loop mod new not of or others out overriding package pragma private procedure protected raise range record rem renames requeue return reverse select separate some subtype synchronized tagged task terminate then type until use when while with xor",
    types:
      "boolean character wide_character integer natural positive float long_float duration string",
    constants: "true false null",
    typeAfter: "type subtype package task protected",
    funcAfter: "procedure function",
  },
  comments: { line: "--" },
  strings: [{ quote: '"', escape: esc.doubled }],
  rules: [
    lit(":=", "oper"),
    // Ada based numeric literals (16#FF_00#, 2#1010#, 16#F.F#E+2)
    rule(
      p
        .seq(
          p.span(cs.digit, { min: 1 }),
          "#",
          p.span(cs.hex.union("_."), { min: 1 }),
          "#",
          p.opt(p.seq(p.char(cs.of("eE")), p.opt(p.char(cs.of("+-"))), p.span(cs.digit, { min: 1 }))),
        )
        .emit("num"),
    ),
    // Character literal ('A', ''') vs Ada attribute (Arr'Range, T'First)
    rule(p.seq("'", p.char(cs.not("\n")), "'").emit("str"), {
      prevNot: cs.identCont.union(")"),
    }),
    sigilIdent("'", { emit: "prop" }),
    lit("'", "punct"),
  ],
});
