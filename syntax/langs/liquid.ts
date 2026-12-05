import {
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

const LIQUID_WORDS = words({
  kwd: "and as assign break by capture case cols comment contains continue cycle decrement doc echo else elsif endcapture endcase endcomment enddoc endfor endform endif endjavascript endpaginate endraw endschema endstyle endtablerow endunless for form if in include increment javascript layout limit liquid offset or paginate raw render reversed schema section sections style tablerow unless when with",
  const: "true false nil null empty blank",
});

export default markupLang({
  name: "liquid",
  extensions: ["liquid"],
  embedTags: true,
  extend: (g) => {
    const liqTag = g.mode("liqTag");
    const liqExpr = g.mode("liqExpr");
    const liqComment = g.mode("liqComment");
    const liqRaw = g.mode("liqRaw");
    const afterDot = g.afterDot();

    const liqBody: SyntaxRule[] = [
      // Inline `#` comments (`{% # ... %}` and `# ...` inside `{% liquid %}`); stops before `%}` / `-%}`.
      rule(
        p
          .seq(
            "#",
            p.repeat(
              p.choice(
                p.span(cs.not("\n%-"), { min: 1 }),
                p.seq(p.notLook(p.choice("-%}", "%}")), p.char(cs.of("%-"))),
              ),
            ),
          )
          .emit("cmnt"),
        { prevIn: cs.allWs.union("%") },
      ),
      string('"', { escape: esc.none }),
      string("'", { escape: esc.none }),
      number(),
      // Filter: `| upcase`, `| date: "%Y"`
      rule(
        p.seq(
          p.lit("|").emit("oper"),
          p.span(cs.ws),
          p.seq(p.char(cs.identStart), p.span(cs.identCont)).emit("func"),
        ),
      ),
      lit(["==", "!=", "<=", ">=", ".."], "oper"),
      lit(["=", "<", ">", "|"], "oper"),
      lit(".", "punct", { trans: g.push(afterDot) }),
      lit(["(", ")", "[", "]", ",", ":"], "punct"),
      identRule({ table: LIQUID_WORDS }).fallback("var").toRule(),
    ];

    liqTag.skipSpaces().rules(
      lit(["-%}", "%}"], "punct", { trans: g.pop() }),
      ...liqBody,
    );

    liqExpr.skipSpaces().rules(
      lit(["-}}", "}}"], "punct", { trans: g.pop() }),
      ...liqBody,
    );

    const commentOpen = p.seq(
      p.choice("{%-", "{%").emit("cmnt"),
      p.span(cs.ws),
      p.lit("comment").emit("cmnt"),
      p.span(cs.ws),
      p.choice("-%}", "%}").emit("cmnt"),
    );

    liqComment.defaultKind("cmnt").rules(
      rule(commentOpen, { trans: g.push(liqComment) }),
      rule(
        p.seq(
          p.choice("{%-", "{%").emit("cmnt"),
          p.span(cs.ws),
          p.lit("endcomment").emit("cmnt"),
          p.span(cs.ws),
          p.choice("-%}", "%}").emit("cmnt"),
        ),
        { trans: g.pop() },
      ),
    );

    liqRaw.defaultKind("plain").rules(
      rule(
        p.seq(
          p.choice("{%-", "{%").emit("punct"),
          p.span(cs.ws),
          p.lit("endraw").emit("kwd"),
          p.span(cs.ws),
          p.choice("-%}", "%}").emit("punct"),
        ),
        { trans: g.pop() },
      ),
    );

    const templateRules: SyntaxRule[] = [
      rule(commentOpen, { trans: g.push(liqComment) }),
      rule(
        p.seq(
          p.choice("{%-", "{%").emit("punct"),
          p.span(cs.ws),
          p.lit("raw").emit("kwd"),
          p.span(cs.ws),
          p.choice("-%}", "%}").emit("punct"),
        ),
        { trans: g.push(liqRaw) },
      ),
      rule(
        p.seq(
          p.choice("{%-", "{%").emit("punct"),
          p.span(cs.ws),
          p.lit("schema").emit("kwd"),
          p.span(cs.ws),
          p.choice("-%}", "%}").emit("punct"),
          p.until("{%", { body: { embedLookup: "json" } }),
        ),
      ),
      lit(["{%-", "{%"], "punct", { trans: g.push(liqTag) }),
      lit(["{{-", "{{"], "punct", { trans: g.push(liqExpr) }),
    ];

    const attrDbl = g.mode("liqAttrDbl");
    const attrSgl = g.mode("liqAttrSgl");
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
