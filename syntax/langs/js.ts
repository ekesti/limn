import { jsLang } from "../dsl/index.ts";

export default jsLang({
  name: "js",
  aliases: ["javascript", "mjs", "cjs"],
  extensions: ["js", "mjs", "cjs"],
  typed: false,
  jsx: false,
});
