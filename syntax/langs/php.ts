import {
  bracketAttr,
  codeLang,
  cs,
  esc,
  heredoc,
  interp,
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

    const phpDoc = heredoc("<<<")
      .restOfLine(p.span(cs.ws))
      .strip("ws")
      .allowTrail();

    return [
      bracketAttr(g, ctx, ["#["]),
      // Single-line `//` and `#` comments stop before `?>` (PHP closing tag ends line comments).
      rule(
        p
          .seq(
            p.choice("//", "#"),
            p.repeat(
              p.choice(
                p.span(cs.not("\n?"), { min: 1 }),
                p.seq(p.notLook("?>"), p.lit("?")),
              ),
            ),
          )
          .emit("cmnt"),
      ),
      lit(["<?php", "<?=", "?>"], "kwd"),
      lit(["?->", "->"], "oper", { trans: g.push(afterArrow) }),
      // PHP 7.3+ flexible nowdoc (<<<'NOW' ... NOW) and interpolated heredoc (<<<EOT / <<<"EOT" ... EOT)
      phpDoc.delim((cap) => p.seq("'", cap(phpHeredocDelim), "'")).toRule(),
      phpDoc
        .delim((cap) => p.choice(p.seq('"', cap(phpHeredocDelim), '"'), cap(phpHeredocDelim)))
        .bodyMode(heredocStr)
        .toRule(),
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
  comments: { block: ["/*", "*/"] },
  strings: [
    {
      quote: '"',
      multiline: true,
      escape: esc.backslash("hex2", "uBrace", "oct3"),
      interp: interp.dollar(),
      extraRules: (g, { interpExpr }) => [
        lit("{", "kwd", { nextIn: cs.of("$"), trans: g.push(interpExpr!) }),
      ],
    },
    { quote: "'", multiline: true, escLits: ["\\'", "\\\\"] },
  ],
  sigils: { prefixes: "$" },
});
