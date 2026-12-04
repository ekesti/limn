import { codeLang, cs, esc, interp, lit, p, rule } from "../dsl/index.ts";

export default codeLang({
  name: "hcl",
  aliases: ["terraform", "tf"],
  group: "data",
  extensions: ["hcl", "tf"],
  rules: (g, ctx) => {
    const heredocStr = g.mode("heredocStr");
    heredocStr
      .defaultKind("str")
      .onNewline(g.stay())
      .rules(
        lit(["$${", "%%{"], "esc"),
        lit("${", "kwd", { trans: g.push(ctx.interpExpr!) }),
      );

    return (
      [
        ["<<-", "ws"],
        ["<<", undefined],
      ] as const
    ).map(([open, strip]) =>
      rule(
        p.heredoc({
          open,
          openKind: "oper",
          space: p.empty(),
          strip,
          delim: (cap) => cap(p.seq(p.char(cs.identStart), p.span(cs.identCont, { max: 31 }))),
          delimKind: "kwd",
          restOfLine: p.span(cs.of(" \t\r")),
          bodyKind: "plain",
          bodyMode: heredocStr,
        }),
      ),
    );
  },
  words: {
    keywords:
      "check data dynamic else for if in import locals module moved output provider removed resource terraform variable",
    types: "any bool list map number object set string tuple",
    constants: "true false null",
    cont: cs.hyphenIdent,
  },
  comments: { line: ["#", "//"], block: ["/*", "*/"] },
  strings: [{ quote: '"', escape: esc.backslash("u4", "u8"), interp: interp.expr("${"), escLits: ["$${", "%%{"] }],
});
