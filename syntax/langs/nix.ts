import { codeLang, cs, esc, interp, lit, p, rule, sigilIdent } from "../dsl/index.ts";

const NIX_PATH_CONT = cs.identCont.union("/.-+");

export default codeLang({
  name: "nix",
  group: "scripting",
  extensions: ["nix"],
  rules: [
    sigilIdent("<", { cont: cs.identCont.union("-./"), close: ">", emit: "str" }),
    rule(p.seq(p.choice("./", "../"), p.span(NIX_PATH_CONT)).emit("str")),
    rule(
      p.seq("/", p.notLook(p.char(cs.of("*/"))), p.span(NIX_PATH_CONT, { min: 1 })).emit("str"),
      { prevIn: cs.allWs.union("=[(") },
    ),
  ],
  words: {
    keywords: "assert else if import in inherit let or rec then with",
    constants: "true false null",
    cont: cs.identCont.union("-'"),
  },
  comments: { line: "#", block: ["/*", "*/"] },
  strings: [
    {
      quote: "''",
      multiline: true,
      interp: interp.expr("${"),
      escLits: ["'''", "''$"],
      extraRules: [
        lit("$$", "str"),
        rule(p.seq("''\\", p.opt(p.anyUtf8())).emit("esc")),
      ],
    },
    {
      quote: '"',
      multiline: true,
      escape: esc.backslash(),
      interp: interp.expr("${"),
      extraRules: [lit("$$", "str")],
    },
  ],
});
