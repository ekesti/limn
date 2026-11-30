import { jsLang, type LangSpec } from "../tools/compiler/dsl/index.ts";

const lang: LangSpec = jsLang({
  name: "js",
  aliases: ["javascript", "mjs", "cjs"],
  extensions: ["js", "mjs", "cjs"],
  typed: false,
  jsx: false,
});

export default lang;
