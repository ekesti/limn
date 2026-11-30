import { codeLang, cs, hexFloat, p, rule } from "../dsl/index.ts";

export default codeLang({
  name: "lua",
  group: "scripting",
  extensions: ["lua"],
  extraRules: [
    hexFloat(),
    rule(
      p
        .delimited({
          open: "--[",
          capture: p.span(cs.of("=")),
          openAfter: "[",
          closePre: "]",
          closePost: "]",
        })
        .emit("cmnt", { todo: true }),
    ),
    rule(
      p
        .delimited({
          open: "[",
          capture: p.span(cs.of("=")),
          openAfter: "[",
          closePre: "]",
          closePost: "]",
        })
        .emit("str"),
    ),
  ],
  words: {
    keywords:
      "and break do else elseif end for function goto if in local not or repeat return then until while",
    constants: "true false nil",
  },
  comments: { line: "--" },
  strings: [
    { quote: '"', escape: "backslash" },
    { quote: "'", escape: "backslash" },
  ],
});
