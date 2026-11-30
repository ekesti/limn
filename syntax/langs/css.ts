import { stylesheetLang, type SyntaxLang } from "../dsl/index.ts";

const lang: SyntaxLang = stylesheetLang(
  { name: "css", group: "markup", extensions: ["css"] },
  false,
);

export default lang;
