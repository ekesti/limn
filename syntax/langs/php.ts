import {
  esc,
  bracketAttr,
  codeLang,
  cs,
  lit,
  p,
  rule,
  sigilIdent,
} from "../dsl/index.ts";

const phpHeredocDelim = p.seq(p.char(cs.identStart), p.span(cs.identCont, { max: 31 }));

export default codeLang({
  name: "php",
  group: "app",
  extensions: ["php"],
  afterDot: false,
  rules: (g, ctx) => {
    const heredocStr = g.mode("heredocStr");
    heredocStr
      .defaultKind("str")
      .onNewline(g.stay())
      .rules(
        rule(p.escape(esc.backslash("hex2", "uBrace", "oct3")).emit("esc")),
        lit("${", "kwd", { trans: g.push(ctx.interpExpr!) }),
        lit("{", "kwd", { nextIn: cs.of("$"), trans: g.push(ctx.interpExpr!) }),
        sigilIdent("$", { emit: "var" }),
      );

    const afterArrow = g.afterDot({
      name: "afterArrow",
      start: ctx.start,
      cont: ctx.cont,
    });

    return [
      bracketAttr(g, ctx, ["#["]),
      lit(["<?php", "<?=", "?>"], "kwd"),
      lit(["?->", "->"], "oper", { trans: g.push(afterArrow) }),
      // PHP 7.3+ flexible nowdoc (<<<'NOW' ... NOW) and interpolated heredoc (<<<EOT / <<<"EOT" ... EOT)
      rule(
        p.heredoc({
          open: "<<<",
          openKind: "oper",
          delim: (cap) => p.seq("'", cap(phpHeredocDelim), "'"),
          delimKind: "kwd",
          restOfLine: p.span(cs.of(" \t\r")),
          strip: "ws",
          allowTrail: true,
          bodyKind: "str",
        }),
      ),
      rule(
        p.heredoc({
          open: "<<<",
          openKind: "oper",
          delim: (cap) => p.choice(p.seq('"', cap(phpHeredocDelim), '"'), cap(phpHeredocDelim)),
          delimKind: "kwd",
          restOfLine: p.span(cs.of(" \t\r")),
          strip: "ws",
          allowTrail: true,
          bodyKind: "plain",
          bodyMode: heredocStr,
        }),
      ),
    ];
  },
  words: {
    keywords:
      "abstract and array as break callable case catch class clone const continue declare default die do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile enum eval exit extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield",
    types: "bool float int iterable mixed never object string void self parent",
    constants: "true false null TRUE FALSE NULL",
    typeAfter: "class interface trait enum extends implements new instanceof",
    funcAfter: "function",
  },
  comments: { line: ["//", "#"], block: ["/*", "*/"] },
  strings: [
    {
      quote: '"',
      multiline: true,
      escape: esc.backslash("hex2", "uBrace", "oct3"),
      interp: { open: "${", bareDollar: true },
      extraRules: (g, { interpExpr }) => [
        lit("{", "kwd", { nextIn: cs.of("$"), trans: g.push(interpExpr!) }),
      ],
    },
    { quote: "'", multiline: true, escLits: ["\\'", "\\\\"] },
  ],
  sigils: { prefixes: "$" },
});
