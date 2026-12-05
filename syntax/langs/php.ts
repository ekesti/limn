import {
  bracketAttr,
  codeLang,
  cs,
  esc,
  heredoc,
  identRule,
  interp,
  lit,
  number,
  p,
  rule,
  sigilIdent,
  string,
  words,
} from "../dsl/index.ts";

const phpHeredocDelim = p.seq(p.char(cs.identStart), p.span(cs.identCont, { max: 31 }));
const PHP_KEYWORDS =
  "abstract and array as break callable case catch class clone const continue declare default die do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile enum eval exit extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield";
const PHP_TYPES = "bool float int iterable mixed never object string void self parent";
const PHP_CONSTS = "true false null TRUE FALSE NULL";
const phpTable = words({ kwd: PHP_KEYWORDS, type: PHP_TYPES, const: PHP_CONSTS });
const phpIdentPat = p.seq(p.char(cs.identStart), p.span(cs.identCont));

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

    const afterArrow = g.afterDot({ name: "afterArrow", start: ctx.start, cont: ctx.cont });
    const phpRetColon = g.expect("phpRetColon", lit(":", "punct", { trans: g.to(ctx.typeExpect!) }));
    const phpParams = g.mode("phpParams");
    const phpParamDef = g.mode("phpParamDef");
    const phpParamNested = g.mode("phpParamNested");

    const phpValRules = [
      string('"', { escape: esc.backslash("hex2", "uBrace", "oct3") }),
      string("'", { escape: esc.backslash() }),
      number(),
      sigilIdent("$", { emit: "var" }),
      lit(["(", "["], "punct", { trans: g.push(phpParamNested) }),
      lit(["+", "-", "*", "/", ".", "?", "::", ":", "=>"], "oper"),
      identRule({ table: phpTable, callParen: true, fallback: "var" }).toRule(),
    ] as const;

    phpParamNested
      .skipSpaces()
      .onNewline(g.stay())
      .rules(lit([")", "]"], "punct", { trans: g.pop() }), lit(",", "punct"), ...phpValRules);

    phpParamDef
      .skipSpaces()
      .onNewline(g.stay())
      .rules(
        lit(",", "punct", { trans: g.to(phpParams) }),
        lit(")", "punct", { trans: g.to(phpRetColon) }),
        ...phpValRules,
      );

    phpParams
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        lit(")", "punct", { trans: g.to(phpRetColon) }),
        lit([",", "...", "\\"], "punct"),
        lit(["?", "|", "&"], "oper"),
        lit("=", "oper", { trans: g.to(phpParamDef) }),
        sigilIdent("$", { emit: "var" }),
        identRule({ table: phpTable, fallback: "type" }).toRule(),
      );

    const phpFnAfterName = g.expect("phpFnAfterName", lit("(", "punct", { trans: g.to(phpParams) }));
    const phpFnHead = g.expect(
      "phpFnHead",
      lit("&", "oper"),
      lit("(", "punct", { trans: g.to(phpParams) }),
      rule(phpIdentPat.emit("func"), { trans: g.to(phpFnAfterName) }),
    );

    const phpDoc = heredoc("<<<").restOfLine(p.span(cs.ws)).strip("ws").allowTrail();

    return [
      bracketAttr(g, ctx, ["#["]),
      rule(
        p
          .seq(
            p.choice("//", "#"),
            p.repeat(p.choice(p.span(cs.not("\n?"), { min: 1 }), p.seq(p.notLook("?>"), p.lit("?")))),
          )
          .emit("cmnt"),
      ),
      lit(["<?php", "<?=", "?>"], "kwd"),
      rule(p.seq(p.choice("function", "fn").emit("kwd"), p.notLook(p.char(cs.identCont))), {
        prevNot: cs.identCont,
        trans: g.push(phpFnHead),
      }),
      lit(["?->", "->"], "oper", { trans: g.push(afterArrow) }),
      phpDoc.delim((cap) => p.seq("'", cap(phpHeredocDelim), "'")).toRule(),
      phpDoc
        .delim((cap) => p.choice(p.seq('"', cap(phpHeredocDelim), '"'), cap(phpHeredocDelim)))
        .bodyMode(heredocStr)
        .toRule(),
    ];
  },
  words: {
    keywords: PHP_KEYWORDS,
    types: PHP_TYPES,
    constants: PHP_CONSTS,
    typeAfter: "class interface trait enum extends new instanceof",
    typeListAfter: "implements",
    typePathSep: "\\",
    typeBinOps: ["|", "&"],
    typePrefixRules: [lit("?", "oper"), lit("\\", "punct")],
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
