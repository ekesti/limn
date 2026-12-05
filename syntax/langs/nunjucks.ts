import {
  blockComment,
  cs,
  esc,
  identRule,
  lit,
  markupLang,
  number,
  p,
  rule,
  string,
  type SyntaxRule,
  words,
} from "../dsl/index.ts";

const NJK_WORDS = words({
  kwd: "and as asyncAll asyncEach block call context defined elif else endall endblock endcall endeach endfilter endfor endif endmacro endraw endset endverbatim extends filter for from if ignore import in is loop macro missing not or raw set super undefined verbatim with without",
  const: "true false null none",
});

const njkEsc = esc.backslash("hex2", "u4");

export default markupLang({
  name: "nunjucks",
  aliases: ["njk"],
  extensions: ["njk", "nunjucks"],
  embedTags: true,
  extend: (g) => {
    const njkTag = g.mode("njkTag");
    const njkExpr = g.mode("njkExpr");
    const njkRaw = g.mode("njkRaw");
    const afterDot = g.afterDot();

    const njkBody: SyntaxRule[] = [
      string('"', { escape: njkEsc }),
      string("'", { escape: njkEsc }),
      number(),
      // Filter: `| escape`, `| join(", ")`
      rule(
        p.seq(
          p.lit("|").emit("oper"),
          p.span(cs.ws),
          p.seq(p.char(cs.identStart), p.span(cs.identCont)).emit("func"),
        ),
      ),
      lit(["==", "!=", "<=", ">=", "//", "**"], "oper"),
      lit(["~", "+", "-", "*", "/", "%", "=", "<", ">", "|"], "oper"),
      lit(".", "punct", { trans: g.push(afterDot) }),
      lit(["(", ")", "[", "]", "{", "}", ",", ":"], "punct"),
      identRule({ table: NJK_WORDS }).fallback("var").callParen().toRule(),
    ];

    njkTag.skipSpaces().rules(
      lit(["-%}", "+%}", "%}"], "punct", { trans: g.pop() }),
      ...njkBody,
    );

    njkExpr.skipSpaces().rules(
      lit(["-}}", "}}"], "punct", { trans: g.pop() }),
      ...njkBody,
    );

    const rawOpen = p.seq(
      p.choice("{%-", "{%+", "{%").emit("punct"),
      p.span(cs.ws),
      p.choice("raw", "verbatim").emit("kwd"),
      p.span(cs.ws),
      p.choice("-%}", "+%}", "%}").emit("punct"),
    );

    njkRaw.defaultKind("plain").rules(
      rule(rawOpen, { trans: g.push(njkRaw) }),
      rule(
        p.seq(
          p.choice("{%-", "{%+", "{%").emit("punct"),
          p.span(cs.ws),
          p.choice("endraw", "endverbatim").emit("kwd"),
          p.span(cs.ws),
          p.choice("-%}", "+%}", "%}").emit("punct"),
        ),
        { trans: g.pop() },
      ),
    );

    const templateRules: SyntaxRule[] = [
      blockComment("{#", "#}"),
      rule(rawOpen, { trans: g.push(njkRaw) }),
      lit(["{%-", "{%+", "{%"], "punct", { trans: g.push(njkTag) }),
      lit(["{{-", "{{"], "punct", { trans: g.push(njkExpr) }),
    ];

    const attrDbl = g.mode("njkAttrDbl");
    const attrSgl = g.mode("njkAttrSgl");
    attrDbl.defaultKind("str").rules(lit('"', "str", { trans: g.pop() }), ...templateRules);
    attrSgl.defaultKind("str").rules(lit("'", "str", { trans: g.pop() }), ...templateRules);

    return {
      root: templateRules,
      attrs: templateRules,
      attrStrings: [
        lit('"', "str", { trans: g.to(attrDbl) }),
        lit("'", "str", { trans: g.to(attrSgl) }),
      ],
      attrVal: templateRules,
    };
  },
});
