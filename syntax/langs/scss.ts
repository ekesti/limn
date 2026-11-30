import { stylesheetLang, type SyntaxLang } from "../dsl/index.ts";

const lang: SyntaxLang = stylesheetLang(
  {
    name: "scss",
    group: "markup",
    extensions: ["scss", "sass", "less"],
  },
  true,
);

export default lang;
