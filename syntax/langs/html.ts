import { markupLang } from "../dsl/index.ts";

export default markupLang({
  name: "html",
  aliases: ["htm", "xhtml"],
  extensions: ["html", "htm"],
  embedTags: true,
});
