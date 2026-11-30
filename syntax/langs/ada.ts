import { codeLang, cs, lit, p, rule, sigilIdent } from "../dsl/index.ts";

export default codeLang({
  name: "ada",
  aliases: ["adb", "ads"],
  group: "clike",
  extensions: ["adb", "ads", "ada"],
  words: {
    foldCase: true,
    keywords:
      "abort abs abstract accept access aliased all and array at begin body case constant declare delay delta digits do else elsif end entry exception exit for function generic goto if in interface is limited loop mod new not null of or others out overriding package pragma private procedure protected raise range record rem renames requeue return reverse select separate some subtype synchronized tagged task terminate then type until use when while with xor",
    types:
      "boolean character wide_character integer natural positive float long_float duration string access",
    constants: "true false null",
    typeAfter: "type subtype package procedure function task protected",
  },
  comments: { line: "--" },
  strings: [{ quote: '"', escape: "doubled" }],
  extraRules: [
    // Character literal ('A') vs Ada attribute (Arr'Range, T'First)
    rule(p.seq("'", p.char(cs.not("'\n")), "'").emit("str"), {
      prevNot: cs.identCont.union(")"),
    }),
    sigilIdent("'", { emit: "prop" }),
    lit("'", "punct"),
  ],
});
