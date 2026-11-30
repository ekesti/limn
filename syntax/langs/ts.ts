import { jsLang, type LangSpec } from "../dsl/compat-index.ts";

const lang: LangSpec = jsLang({
  name: "ts",
  aliases: ["typescript", "mts", "cts"],
  extensions: ["ts", "mts", "cts"],
  typed: true,
  jsx: false,
});

export default lang;
