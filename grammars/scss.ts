import { type LangSpec, stylesheetLang } from "../tools/compiler/dsl/index.ts";

const lang: LangSpec = stylesheetLang(
  {
    name: "scss",
    group: "markup",
    extensions: ["scss", "sass", "less"],
  },
  true,
);

export default lang;
