import { codeLang, cs, esc, heredoc, interp, lit, p } from "../dsl/index.ts";

export default codeLang({
  name: "hcl",
  aliases: ["terraform", "tf", "tfvars", "tofu"],
  group: "data",
  extensions: ["hcl", "tf", "tfvars", "tofu"],
  rules: (g, ctx) => {
    const heredocStr = g.mode("heredocStr");
    heredocStr
      .defaultKind("str")
      .onNewline(g.stay())
      .rules(
        lit(["$${", "%%{"], "esc"),
        lit(["${", "%{"], "kwd", { trans: g.push(ctx.interpExpr!) }),
      );

    const hclDoc = heredoc()
      .noSpace()
      .delim((cap) => cap(p.seq(p.char(cs.identStart), p.span(cs.identCont, { max: 31 }))))
      .restOfLine(p.span(cs.ws))
      .bodyMode(heredocStr);

    return [
      hclDoc.open("<<-", { strip: "ws" }).toRule(),
      hclDoc.open("<<").toRule(),
    ];
  },
  words: {
    keywords:
      "check data dynamic else endfor endif for if in import locals module moved output provider removed resource terraform variable",
    types: "any bool list map number object set string tuple",
    constants: "true false null",
    cont: cs.hyphenIdent,
  },
  comments: { line: ["#", "//"], block: ["/*", "*/"] },
  strings: [
    {
      quote: '"',
      escape: esc.backslash("u4", "u8"),
      interp: interp.expr("${"),
      escLits: ["$${", "%%{"],
      extraRules: (g, ctx) => [lit("%{", "kwd", { trans: g.push(ctx.interpExpr!) })],
    },
  ],
});
