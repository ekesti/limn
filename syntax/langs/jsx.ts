import { jsLang, type SyntaxLang } from "../dsl/index.ts";

const lang: SyntaxLang = jsLang({
  name: "jsx",
  extensions: ["jsx"],
  typed: false,
  jsx: true,
});

export default lang;
