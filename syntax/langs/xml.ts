import { markupLang } from "../dsl/index.ts";

export default markupLang({
  name: "xml",
  aliases: ["plist", "xaml", "csproj", "xsl", "xslt"],
  extensions: ["xml", "xaml", "csproj", "xsl", "xslt"],
});
