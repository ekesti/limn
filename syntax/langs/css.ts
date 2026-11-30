import { type LangSpec, stylesheetLang } from "../dsl/index.ts";

const lang: LangSpec = stylesheetLang(
  { name: "css", group: "markup", extensions: ["css"] },
  false,
);

export default lang;
