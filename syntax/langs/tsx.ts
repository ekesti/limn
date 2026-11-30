import { jsLang, type LangSpec } from "../dsl/compat-index.ts";

const lang: LangSpec = jsLang({
  name: "tsx",
  extensions: ["tsx"],
  typed: true,
  jsx: true,
});

export default lang;
