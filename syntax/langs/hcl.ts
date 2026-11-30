import { codeLang, cs } from "../dsl/index.ts";

export default codeLang({
  name: "hcl",
  aliases: ["terraform", "tf"],
  group: "data",
  extensions: ["hcl", "tf"],
  words: {
    keywords:
      "check data dynamic else for if in import locals module moved output provider removed resource terraform variable",
    types: "any bool list map number object set string tuple",
    constants: "true false null",
    cont: cs.hyphenIdent,
  },
  comments: { line: ["#", "//"], block: ["/*", "*/"] },
  strings: [{ quote: '"', escape: "backslash", interp: "dollarBrace" }],
});
