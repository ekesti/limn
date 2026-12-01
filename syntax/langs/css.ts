import { stylesheetLang, type SyntaxLang } from "../dsl/index.ts";

const lang: SyntaxLang = stylesheetLang({
  name: "css",
  group: "web",
  extensions: ["css"],
});

export default lang;
