import { cdataRule, markupLang } from "../dsl/index.ts";

export default markupLang({
  name: "svg",
  extensions: ["svg"],
  embedTags: true,
  cdataEmbed: true,
  extend: (g) => ({ root: [cdataRule(g)] }),
});
