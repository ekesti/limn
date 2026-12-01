import { stylesheetLang, type SyntaxLang } from "../dsl/index.ts";

const lang: SyntaxLang = stylesheetLang({
  name: "css",
  group: "markup",
  extensions: ["css"],
});

export default lang;
