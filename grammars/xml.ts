import { type LangSpec, markupLang } from "../tools/compiler/dsl/index.ts";

const lang: LangSpec = markupLang({
  name: "xml",
  aliases: ["svg", "plist"],
  extensions: ["xml", "svg"],
  xmlMode: true,
});

export default lang;
