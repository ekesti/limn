import { jsLang } from "../dsl/index.ts";

export default jsLang({
  name: "ts",
  aliases: ["typescript", "mts", "cts"],
  extensions: ["ts", "mts", "cts"],
  typed: true,
  jsx: false,
  extraClassIntro: ["struct"],
});
