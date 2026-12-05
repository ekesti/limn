import { braceExprRules, frontmatterRule, markupLang } from "../dsl/index.ts";

export default markupLang({
  name: "astro",
  extensions: ["astro"],
  embedTags: true,
  defaultScriptLang: "ts",
  directives: ["client:", "set:", "is:"],
  extend: () => {
    const brace = braceExprRules("tsx");
    return {
      root: [frontmatterRule("ts"), ...(brace.root ?? [])],
      attrs: brace.attrs,
      attrVal: brace.attrVal,
    };
  },
});
