import { codeLang, cs, p, rule } from "../dsl/index.ts";

export default codeLang({
  name: "r",
  group: "scripting",
  extensions: ["r"],
  extraRules: [
    // Infix operators (%in%, %>%, %*%, %%, %/%)
    rule(p.seq("%", p.span(cs.not("%\n"), { min: 1 }), "%").emit("oper")),
  ],
  words: {
    keywords:
      "break else for function if in next repeat return while library require source stop warning message",
    types:
      "character complex factor integer list logical matrix numeric vector",
    constants:
      "TRUE FALSE NULL NA NaN Inf NA_integer_ NA_real_ NA_complex_ NA_character_",
  },
  comments: { line: "#" },
  strings: [
    { quote: '"', multiline: true, escape: "backslash" },
    { quote: "'", multiline: true, escape: "backslash" },
  ],
});
