import { jsLang } from "../dsl/index.ts";

export default jsLang({
  name: "arkts",
  aliases: ["ets"],
  extensions: ["ets"],
  typed: true,
  jsx: false,
  extraKeywords: "struct",
  extraClassIntro: ["struct"],
});
