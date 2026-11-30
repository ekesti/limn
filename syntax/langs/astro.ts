import { markupLang, type SyntaxLang } from "../dsl/index.ts";

const lang: SyntaxLang = markupLang({
  name: "astro",
  extensions: ["astro"],
  htmlMode: true,
  braceExprJS: true,
  braceExprLang: "ts",
  frontmatter: true,
  directives: true,
});

export default lang;
