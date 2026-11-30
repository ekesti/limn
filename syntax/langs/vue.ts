import { type LangSpec, markupLang } from "../dsl/index.ts";

const lang: LangSpec = markupLang({
  name: "vue",
  extensions: ["vue"],
  htmlMode: true,
  mustacheJS: true,
  directives: true,
});

export default lang;
