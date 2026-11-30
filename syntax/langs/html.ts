import { markupLang, type SyntaxLang } from "../dsl/index.ts";

const lang: SyntaxLang = markupLang({
  name: "html",
  aliases: ["htm"],
  extensions: ["html", "htm"],
  htmlMode: true,
});

export default lang;
