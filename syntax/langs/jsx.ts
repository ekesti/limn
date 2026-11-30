import { jsLang, type LangSpec } from "../dsl/compat-index.ts";

const lang: LangSpec = jsLang({
  name: "jsx",
  extensions: ["jsx"],
  typed: false,
  jsx: true,
});

export default lang;
