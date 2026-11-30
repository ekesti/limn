import {
  codeLang,
  cs,
  escapeSeq,
  lit,
  p,
  rule,
  sigilIdent,
} from "../dsl/index.ts";

const NIX_PATH_CONT = cs.identCont.union("/.-+");

export default codeLang({
  name: "nix",
  group: "scripting",
  extensions: ["nix"],
  extend: (g, { interpExpr }) => {
    const nixStr = g.interpString("nixStr", {
      close: "''",
      multiline: true,
      exprOpener: "${",
      exprMode: interpExpr,
      escLits: ["'''", "''$"],
      extraRules: [escapeSeq("''\\", "esc")],
    });
    return [
      lit("''", "str", { trans: g.push(nixStr) }),
      sigilIdent("<", { cont: cs.identCont.union("-./"), close: ">", emit: "str" }),
      rule(p.seq(p.choice("./", "../"), p.span(NIX_PATH_CONT)).emit("str")),
      rule(
        p.seq("/", p.notLook(p.char(cs.of("*/"))), p.span(NIX_PATH_CONT, { min: 1 })).emit("str"),
        { prevIn: cs.of(" \t\n=[(") },
      ),
    ];
  },
  words: {
    keywords: "assert else if import in inherit let or rec then with",
    constants: "true false null",
    cont: cs.identCont.union("-'"),
  },
  comments: { line: "#", block: ["/*", "*/"] },
  strings: [
    { quote: '"', multiline: true, escape: "backslash", interp: "dollarBrace" },
  ],
});
