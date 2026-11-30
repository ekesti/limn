import { type LangSpec, markupLang } from "../dsl/index.ts";

const lang: LangSpec = markupLang({
  name: "astro",
  extensions: ["astro"],
  htmlMode: true,
  braceExprJS: true,
  braceExprLang: "ts",
  frontmatter: true,
  directives: true,
});

export default lang;
