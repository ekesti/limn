import { jsLang, type SyntaxLang } from "../dsl/index.ts";

const lang: SyntaxLang = jsLang({
  name: "tsx",
  extensions: ["tsx"],
  typed: true,
  jsx: true,
});

export default lang;
