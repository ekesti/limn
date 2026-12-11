import {
  blockComment,
  cs,
  lit,
  markupLang,
  p,
  rule,
  type SyntaxRule,
  type Trans,
} from "../dsl/index.ts";

const rbDblStr = p.seq(
  '"',
  p.repeat(p.choice(p.span(cs.not('"\\'), { min: 1 }), p.seq("\\", p.anyUtf8()))),
  p.opt('"'),
);
const rbSglStr = p.seq(
  "'",
  p.repeat(p.choice(p.span(cs.not("'\\"), { min: 1 }), p.seq("\\", p.anyUtf8()))),
  p.opt("'"),
);

function erbTagRule(tr?: Trans): SyntaxRule {
  return rule(
    p.seq(
      p.choice("<%==", "<%=", "<%-", "<%").emit("punct"),
      p
        .repeat(
          p.choice(
            rbDblStr,
            rbSglStr,
            p.span(cs.not("%-\"'"), { min: 1 }),
            p.seq(p.notLook(p.choice("-%>", "%>")), p.char(cs.of("%-"))),
          ),
        )
        .embedLookup("rb"),
      p.opt(p.choice("-%>", "%>").emit("punct")),
    ),
    tr ? { trans: tr } : undefined,
  );
}

export default markupLang({
  name: "erb",
  aliases: ["rhtml"],
  extensions: ["erb", "rhtml"],
  embedTags: true,
  extend: (g) => {
    const makeErbRules = (tr?: Trans): SyntaxRule[] => [
      blockComment("<%#", "%>", tr ? { trans: tr } : undefined),
      lit(["<%%", "%%>"], "esc", tr ? { trans: tr } : undefined),
      erbTagRule(tr),
    ];

    const templateRules = makeErbRules();
    const attrDbl = g.mode("erbAttrDbl");
    const attrSgl = g.mode("erbAttrSgl");
    attrDbl.defaultKind("str").rules(lit('"', "str", { trans: g.pop() }), ...templateRules);
    attrSgl.defaultKind("str").rules(lit("'", "str", { trans: g.pop() }), ...templateRules);

    return {
      root: templateRules,
      attrs: templateRules,
      attrStrings: [
        lit('"', "str", { trans: g.to(attrDbl) }),
        lit("'", "str", { trans: g.to(attrSgl) }),
      ],
      attrVal: makeErbRules(g.pop()),
    };
  },
});
