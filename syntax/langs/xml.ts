import { cdataRule, markupLang } from "../dsl/index.ts";

export default markupLang({
  name: "xml",
  aliases: ["svg", "plist"],
  extensions: ["xml", "svg"],
  extend: (g) => ({ root: [cdataRule(g)] }),
});
