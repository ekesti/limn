import { stylesheetLang } from "../dsl/index.ts";

export default stylesheetLang({
  name: "css",
  aliases: ["wxss", "qss"],
  group: "web",
  extensions: ["css", "wxss", "qss"],
});
