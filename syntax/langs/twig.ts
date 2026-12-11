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

const TWIG_WORDS = words({
  kwd: "and apply as autoescape block cache deprecated do else elseif embed endapply endautoescape endblock endcache endembed endfilter endfor endif endmacro endsandbox endset endverbatim endwith extends filter flush for from if ignore import in include is macro missing not only or sandbox set use verbatim with",
  const: "true false null none",
});

const twigEsc = esc.backslash("hex2", "u4");

export default markupLang({
  name: "twig",
  extensions: ["twig"],
  embedTags: true,
  extend: (g) => {
    const twigTag = g.mode("twigTag");
    const twigExpr = g.mode("twigExpr");
    const twigBrace = g.mode("twigBrace");
    const twigInterp = g.mode("twigInterp");
    const twigRaw = g.mode("twigRaw");
    const afterDot = g.afterDot();

    const twigDblStr = g.interpString("twigDblStr", {
      close: '"',
      exprOpener: "#{",
      exprMode: twigInterp,
      escape: twigEsc,
    });

    const twigBody: SyntaxRule[] = [
      lit('"', "str", { trans: g.push(twigDblStr) }),
      string("'", { escape: twigEsc }),
      number(),
      // Filter: `| escape`, `| join(", ")`
      rule(
        p.seq(
          p.lit("|").emit("oper"),
          p.span(cs.ws),
          p.seq(p.char(cs.identStart), p.span(cs.identCont)).emit("func"),
        ),
      ),
      lit(["<=>", "==", "!=", "<=", ">=", "??", "?:", "..", "**", "//", "=>"], "oper"),
      lit(["~", "+", "-", "*", "/", "%", "=", "<", ">", "|", "?"], "oper"),
      lit(".", "punct", { trans: g.push(afterDot) }),
      lit("{", "punct", { trans: g.push(twigBrace) }),
      lit(["(", ")", "[", "]", ",", ":"], "punct"),
      identRule({ table: TWIG_WORDS }).fallback("var").callParen().toRule(),
    ];

    twigBrace.skipSpaces().rules(
      lit("}", "punct", { trans: g.pop() }),
      ...twigBody,
    );

    twigInterp.skipSpaces().rules(
      lit("}", "kwd", { trans: g.pop() }),
      ...twigBody,
    );

    twigTag.skipSpaces().rules(
      lit(["-%}", "~%}", "%}"], "punct", { trans: g.pop() }),
      ...twigBody,
      lit("}", "punct"),
    );

    twigExpr.skipSpaces().rules(
      lit(["-}}", "~}}", "}}"], "punct", { trans: g.pop() }),
      ...twigBody,
      lit("}", "punct"),
    );

    const rawOpen = p.seq(
      p.choice("{%-", "{%~", "{%").emit("punct"),
      p.span(cs.allWs),
      p.lit("verbatim").emit("kwd"),
      p.span(cs.allWs),
      p.choice("-%}", "~%}", "%}").emit("punct"),
    );

    twigRaw.defaultKind("plain").rules(
      rule(
        p.seq(
          p.choice("{%-", "{%~", "{%").emit("punct"),
          p.span(cs.allWs),
          p.lit("endverbatim").emit("kwd"),
          p.span(cs.allWs),
          p.choice("-%}", "~%}", "%}").emit("punct"),
        ),
        { trans: g.pop() },
      ),
    );

    const makeTemplateRules = (inAttrVal: boolean): SyntaxRule[] => {
      const enter = (m: typeof twigTag) => (inAttrVal ? g.to(m) : g.push(m));
      return [
        blockComment("{#", "#}", inAttrVal ? { trans: g.pop() } : undefined),
        rule(rawOpen, { trans: enter(twigRaw) }),
        lit(["{%-", "{%~", "{%"], "punct", { trans: enter(twigTag) }),
        lit(["{{-", "{{~", "{{"], "punct", { trans: enter(twigExpr) }),
      ];
    };

    const templateRules = makeTemplateRules(false);
    const attrDbl = g.mode("twigAttrDbl");
    const attrSgl = g.mode("twigAttrSgl");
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
