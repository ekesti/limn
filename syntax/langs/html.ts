import { type LangSpec, markupLang } from "../dsl/index.ts";

const lang: LangSpec = markupLang({
  name: "html",
  aliases: ["htm"],
  extensions: ["html", "htm"],
  htmlMode: true,
});

export default lang;
