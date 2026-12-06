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

const JINJA_WORDS = words({
  kwd: "and as autoescape block break call context continue defined do elif else endautoescape endblock endcall endfilter endfor endif endmacro endraw endset endtrans endwith extends filter for from if ignore import in include is loop macro missing not or pluralize raw recursive required scoped self set super trans undefined with without",
  const: "True False None true false none",
});

const jinjaEsc = esc.backslash("hex2", "u4");

export default markupLang({
  name: "jinja",
  aliases: ["jinja2", "j2"],
  extensions: ["j2", "jinja", "jinja2"],
  embedTags: true,
  extend: (g) => {
    const jinjaTag = g.mode("jinjaTag");
    const jinjaExpr = g.mode("jinjaExpr");
    const jinjaBrace = g.mode("jinjaBrace");
    const jinjaRaw = g.mode("jinjaRaw");
    const afterDot = g.afterDot();

    const jinjaBody: SyntaxRule[] = [
      string('"', { escape: jinjaEsc }),
      string("'", { escape: jinjaEsc }),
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
      lit("{", "punct", { trans: g.push(jinjaBrace) }),
      lit(["(", ")", "[", "]", ",", ":"], "punct"),
      identRule({ table: JINJA_WORDS }).fallback("var").callParen().toRule(),
    ];

    jinjaBrace.skipSpaces().rules(
      lit("}", "punct", { trans: g.pop() }),
      ...jinjaBody,
    );

    jinjaTag.skipSpaces().rules(
      lit(["-%}", "+%}", "%}"], "punct", { trans: g.pop() }),
      ...jinjaBody,
      lit("}", "punct"),
    );

    jinjaExpr.skipSpaces().rules(
      lit(["-}}", "+}}", "}}"], "punct", { trans: g.pop() }),
      ...jinjaBody,
      lit("}", "punct"),
    );

    const rawOpen = p.seq(
      p.choice("{%-", "{%+", "{%").emit("punct"),
      p.span(cs.allWs),
      p.lit("raw").emit("kwd"),
      p.span(cs.allWs),
      p.choice("-%}", "+%}", "%}").emit("punct"),
    );

    jinjaRaw.defaultKind("plain").rules(
      rule(
        p.seq(
          p.choice("{%-", "{%+", "{%").emit("punct"),
          p.span(cs.allWs),
          p.lit("endraw").emit("kwd"),
          p.span(cs.allWs),
          p.choice("-%}", "+%}", "%}").emit("punct"),
        ),
        { trans: g.pop() },
      ),
    );

    const makeTemplateRules = (inAttrVal: boolean): SyntaxRule[] => {
      const enter = (m: typeof jinjaTag) => (inAttrVal ? g.to(m) : g.push(m));
      return [
        blockComment("{#", "#}", inAttrVal ? { trans: g.pop() } : undefined),
        rule(rawOpen, { trans: enter(jinjaRaw) }),
        lit(["{%-", "{%+", "{%"], "punct", { trans: enter(jinjaTag) }),
        lit(["{{-", "{{+", "{{"], "punct", { trans: enter(jinjaExpr) }),
      ];
    };

    const templateRules = makeTemplateRules(false);
    const attrDbl = g.mode("jinjaAttrDbl");
    const attrSgl = g.mode("jinjaAttrSgl");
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
