import { codeLang, cs, p, rule } from "../dsl/index.ts";

export default codeLang({
  name: "hcl",
  aliases: ["terraform", "tf"],
  group: "data",
  extensions: ["hcl", "tf"],
  extraRules: (
    [
      ["<<-", " "],
      ["<<", undefined],
    ] as const
  ).map(([open, stripByte]) =>
    rule(
      p.heredoc({
        open,
        openKind: "oper",
        space: p.empty(),
        stripByte,
        delim: (cap) => cap(p.seq(p.char(cs.identStart), p.span(cs.identCont, { max: 31 }))),
        delimKind: "kwd",
        restOfLine: p.span(cs.ws),
        bodyKind: "str",
      }),
    ),
  ),
  words: {
    keywords:
      "check data dynamic else for if in import locals module moved output provider removed resource terraform variable",
    types: "any bool list map number object set string tuple",
    constants: "true false null",
    cont: cs.hyphenIdent,
  },
  comments: { line: ["#", "//"], block: ["/*", "*/"] },
  strings: [{ quote: '"', escape: "backslash", interp: "dollarBrace" }],
});
