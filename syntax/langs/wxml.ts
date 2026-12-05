import { lit, markupLang, mustacheRule } from "../dsl/index.ts";

export default markupLang({
  name: "wxml",
  extensions: ["wxml"],
  extraEmbedTags: [{ tag: "wxs", lang: "js" }],
  directives: [
    "wx:",
    "bind:",
    "catch:",
    "mut-bind:",
    "capture-bind:",
    "capture-catch:",
    "mark:",
    "model:",
  ],
  extend: (g) => {
    const mustache = mustacheRule("js");
    const attrDbl = g.mode("wxmlAttrDbl");
    const attrSgl = g.mode("wxmlAttrSgl");
    attrDbl.defaultKind("str").rules(lit('"', "str", { trans: g.pop() }), mustache);
    attrSgl.defaultKind("str").rules(lit("'", "str", { trans: g.pop() }), mustache);
    return {
      root: [mustache],
      attrStrings: [
        lit('"', "str", { trans: g.to(attrDbl) }),
        lit("'", "str", { trans: g.to(attrSgl) }),
      ],
    };
  },
});
