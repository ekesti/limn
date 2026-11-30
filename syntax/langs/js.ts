import { jsLang, type SyntaxLang } from "../dsl/index.ts";

const lang: SyntaxLang = jsLang({
  name: "js",
  aliases: ["javascript", "mjs", "cjs"],
  extensions: ["js", "mjs", "cjs"],
  typed: false,
  jsx: false,
});

export default lang;
