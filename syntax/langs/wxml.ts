import { cs, lit, markupLang, mustacheRule, p, rule } from "../dsl/index.ts";

export default markupLang({
  name: "wxml",
  extensions: ["wxml"],
  extraEmbedTags: [{ tag: "wxs", lang: "js" }],
  directives: [
    "wx:",
    "bind",
    "catch",
    "mut-bind",
    "capture-bind",
    "capture-catch",
    "mark:",
    "model:",
  ],
  extend: (g) => {
    const mustache = mustacheRule("js");
    // Bound attribute mustache at the enclosing quote/newline so unclosed `{{` recovers at `"` / `'`.
    const attrMustache = (quote: '"' | "'") =>
      rule(
        p.seq(
          p.lit("{{").emit("punct"),
          p
            .repeat(
              p.choice(
                p.span(cs.not(`}\n${quote}`), { min: 1 }),
                p.seq(p.notLook("}}"), p.lit("}")),
              ),
            )
            .embedLookup("js"),
          p.opt(p.lit("}}").emit("punct")),
        ),
      );
    const attrDbl = g.mode("wxmlAttrDbl");
    const attrSgl = g.mode("wxmlAttrSgl");
    attrDbl.defaultKind("str").rules(lit('"', "str", { trans: g.pop() }), attrMustache('"'));
    attrSgl.defaultKind("str").rules(lit("'", "str", { trans: g.pop() }), attrMustache("'"));
    return {
      root: [mustache],
      attrStrings: [
        lit('"', "str", { trans: g.to(attrDbl) }),
        lit("'", "str", { trans: g.to(attrSgl) }),
      ],
    };
  },
});
