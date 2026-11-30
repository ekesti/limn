import { markupLang, type SyntaxLang } from "../dsl/index.ts";

const lang: SyntaxLang = markupLang({
  name: "vue",
  extensions: ["vue"],
  htmlMode: true,
  mustacheJS: true,
  directives: true,
});

export default lang;
