import { markupLang } from "../dsl/index.ts";

export default markupLang({
  name: "svg",
  extensions: ["svg"],
  embedTags: true,
  cdataEmbed: true,
});
