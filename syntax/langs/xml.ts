import { cdataRule, markupLang } from "../dsl/index.ts";

export default markupLang({
  name: "xml",
  aliases: ["plist"],
  extensions: ["xml"],
  extend: (g) => ({ root: [cdataRule(g)] }),
});
