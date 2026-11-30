import { markupLang, type SyntaxLang } from "../dsl/index.ts";

const lang: SyntaxLang = markupLang({
  name: "xml",
  aliases: ["svg", "plist"],
  extensions: ["xml", "svg"],
  xmlMode: true,
});

export default lang;
