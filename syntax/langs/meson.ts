import { codeLang, cs, esc, lit, p, rule, strSpec } from "../dsl/index.ts";

const mesonEsc = esc.backslash("hex2", "u4", "u8", "oct3");
const mesonFormatVar = rule(
  p.seq(
    p.lit("@").emit("kwd"),
    p.seq(p.char(cs.identStart), p.span(cs.identCont)).emit("var"),
    p.lit("@").emit("kwd"),
  ),
);

export default codeLang({
  name: "meson",
  group: "shell",
  filenames: ["meson.build", "meson.options", "meson_options.txt"],
  extensions: ["meson"],
  dotLeadingNumber: false,
  rules: [lit(["==", "!=", "<=", ">=", "+="], "oper")],
  words: {
    keywords: "and break continue elif else endforeach endif foreach if in not or",
    constants: "true false",
  },
  comments: { line: "#" },
  strings: [
    strSpec("'").triple().prefix("f").extraRules([mesonFormatVar]),
    strSpec("'").prefix("f").escape(mesonEsc).extraRules([mesonFormatVar]),
    strSpec("'").triple(),
    strSpec("'").escape(mesonEsc),
  ],
});
