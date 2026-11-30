import { jsLang, type SyntaxLang } from "../dsl/index.ts";

const lang: SyntaxLang = jsLang({
  name: "ts",
  aliases: ["typescript", "mts", "cts"],
  extensions: ["ts", "mts", "cts"],
  typed: true,
  jsx: false,
});

export default lang;
