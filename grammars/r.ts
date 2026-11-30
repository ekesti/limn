import { codeLang, type LangSpec } from "../tools/compiler/dsl/index.ts";

const rLang: LangSpec = codeLang({
  name: "r",
  group: "scripting",
  extensions: ["r"],
  keywords:
    "break else for function if in next repeat return while library require source stop warning message",
  types:
    "character complex data.frame factor integer list logical matrix numeric vector",
  constants:
    "TRUE FALSE NULL NA NaN Inf NA_integer_ NA_real_ NA_complex_ NA_character_",
  lineComments: ["#"],
  quotes: "\"'",
  multilineQuotes: "\"'",
  stringEscapes: true,
});

export default rLang;
