import {
  cs,
  esc,
  identRule,
  lit,
  markupLang,
  number,
  p,
  rule,
  sigilHyphen,
  string,
  type SyntaxRule,
  words,
} from "../dsl/index.ts";

const HBS_WORDS = words({
  kwd: "if unless each with else as lookup log this",
  const: "true false null undefined",
});

const HBS_BLOCK_WORDS = words({
  kwd: "if unless each with else lookup log inline",
});

const hbsEsc = esc.backslash("hex2", "u4");

export default markupLang({
  name: "handlebars",
  aliases: ["hbs", "mustache"],
  extensions: ["hbs", "handlebars", "mustache"],
  embedTags: true,
  extend: (g) => {
    const hbsHead = g.mode("hbsHead");
    const hbsBlockHead = g.mode("hbsBlockHead");
    const hbsSubHead = g.mode("hbsSubHead");
    const hbsExpr = g.mode("hbsExpr");
    const hbsRaw = g.mode("hbsRaw");
    const hbsRawBlockHead = g.mode("hbsRawBlockHead");
    const hbsRawBlockArgs = g.mode("hbsRawBlockArgs");
    const hbsRawBlock = g.mode("hbsRawBlock");
    const hbsLongComment = g.mode("hbsLongComment");
    const hbsShortComment = g.mode("hbsShortComment");
    const afterDot = g.expectIdent("afterDot", { cont: cs.hyphenIdent, fallback: "prop" });

    const hbsBody: SyntaxRule[] = [
      string('"', { escape: hbsEsc }),
      string("'", { escape: hbsEsc }),
      number(),
      // Data variables: `@root`, `@index`, `@key`, `@first`, `@last`
      sigilHyphen("@", { emit: "var" }),
      // Subexpression open: `(helper arg1 arg2)`
      lit("(", "punct", { trans: g.push(hbsSubHead) }),
      lit("..", "oper"),
      lit(".", "punct", { trans: g.push(afterDot) }),
      lit(["=", "~", "-"], "oper"),
      lit([")", "[", "]", "|", "/", ","], "punct"),
      // Hash arguments (`key=val`) highlight key as `prop`; other identifiers classify via HBS_WORDS.
      identRule({
        start: cs.identStart,
        cont: cs.hyphenIdent,
        table: HBS_WORDS,
        fallback: "var",
      })
        .beforeTable("=", "prop", { noSpace: true })
        .toRule(),
    ];

    hbsHead
      .skipSpaces()
      .onDefault(g.toReconsume(hbsExpr))
      .rules(
        lit(["~}}", "}}"], "punct", { trans: g.pop() }),
        // Named partial / partial block: `{{> partials/nav}}`, `{{#> layout}}`, `{{>@partial-block}}`
        rule(
          p.seq(
            p.choice("#>", ">").emit("oper"),
            p.span(cs.ws),
            p.seq(p.char(cs.identStart.union("@")), p.span(cs.identCont.union("/-"))).emit("func"),
          ),
          { trans: g.to(hbsExpr) },
        ),
        lit(["#>", ">", "&"], "oper", { trans: g.to(hbsExpr) }),
        lit(["#*", "#", "/", "^"], "oper", { trans: g.to(hbsBlockHead) }),
      );

    hbsBlockHead
      .skipSpaces()
      .onDefault(g.toReconsume(hbsExpr))
      .rules(
        lit(["~}}", "}}"], "punct", { trans: g.pop() }),
        identRule({
          start: cs.identStart,
          cont: cs.identCont.union("/-"),
          table: HBS_BLOCK_WORDS,
          fallback: "func",
          trans: g.to(hbsExpr),
        }).toRule(),
      );

    hbsSubHead
      .skipSpaces()
      .onDefault(g.popReconsume())
      .rules(
        identRule({
          start: cs.identStart,
          cont: cs.hyphenIdent,
          table: HBS_WORDS,
          fallback: "func",
          trans: g.pop(),
        }).toRule(),
      );

    hbsExpr.skipSpaces().rules(
      lit(["~}}", "}}"], "punct", { trans: g.pop() }),
      ...hbsBody,
    );

    hbsRaw.skipSpaces().rules(
      lit(["~}}}", "}~}}", "}}}"], "punct", { trans: g.pop() }),
      ...hbsBody,
    );

    hbsRawBlockHead
      .skipSpaces()
      .onDefault(g.toReconsume(hbsRawBlockArgs))
      .rules(
        lit(["~}}}}", "}}}}"], "punct", { trans: g.to(hbsRawBlock) }),
        rule(
          p.seq(p.lit("raw").emit("kwd"), p.notLook(p.char(cs.identCont.union("/-")))),
          { trans: g.to(hbsRawBlockArgs) },
        ),
        identRule({
          start: cs.identStart,
          cont: cs.identCont.union("/-"),
          fallback: "func",
          trans: g.to(hbsRawBlockArgs),
        }).toRule(),
      );

    hbsRawBlockArgs.skipSpaces().rules(
      lit(["~}}}}", "}}}}"], "punct", { trans: g.to(hbsRawBlock) }),
      ...hbsBody,
    );

    hbsRawBlock.defaultKind("plain").rules(
      rule(
        p.seq(
          p.choice("{{{{~", "{{{{").emit("punct"),
          p.span(cs.allWs),
          p.lit("/").emit("oper"),
          p.span(cs.allWs),
          p.choice(
            p.seq(p.lit("raw").emit("kwd"), p.notLook(p.char(cs.identCont.union("/-")))),
            p.seq(p.char(cs.identStart), p.span(cs.identCont.union("/-"))).emit("func"),
          ),
          p.span(cs.allWs),
          p.choice("~}}}}", "}}}}").emit("punct"),
        ),
        { trans: g.pop() },
      ),
    );

    hbsLongComment.defaultKind("cmnt").rules(
      lit(["--~}}", "--}}"], "cmnt", { trans: g.pop() }),
    );

    hbsShortComment.defaultKind("cmnt").rules(
      lit(["~}}", "}}"], "cmnt", { trans: g.pop() }),
    );

    const makeTemplateRules = (inAttrVal: boolean): SyntaxRule[] => {
      const enter = (m: typeof hbsHead) => (inAttrVal ? g.to(m) : g.push(m));
      return [
        lit("\\{{", "esc", inAttrVal ? { trans: g.pop() } : undefined),
        lit(["{{{{~", "{{{{"], "punct", { trans: enter(hbsRawBlockHead) }),
        lit(["{{~!--", "{{!--"], "cmnt", { trans: enter(hbsLongComment) }),
        lit(["{{~!", "{{!"], "cmnt", { trans: enter(hbsShortComment) }),
        lit(["{{{~", "{{~{", "{{{"], "punct", { trans: enter(hbsRaw) }),
        lit(["{{~", "{{"], "punct", { trans: enter(hbsHead) }),
      ];
    };

    const templateRules = makeTemplateRules(false);
    const attrDbl = g.mode("hbsAttrDbl");
    const attrSgl = g.mode("hbsAttrSgl");
    attrDbl.defaultKind("str").rules(lit('"', "str", { trans: g.pop() }), ...templateRules);
    attrSgl.defaultKind("str").rules(lit("'", "str", { trans: g.pop() }), ...templateRules);

    return {
      root: templateRules,
      attrs: templateRules,
      attrStrings: [
        lit('"', "str", { trans: g.to(attrDbl) }),
        lit("'", "str", { trans: g.to(attrSgl) }),
      ],
      attrVal: makeTemplateRules(true),
    };
  },
});
