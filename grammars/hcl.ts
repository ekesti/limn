import { codeLang, type LangSpec } from "../tools/compiler/dsl/index.ts";

const hclLang: LangSpec = codeLang({
  name: "hcl",
  aliases: ["terraform", "tf"],
  group: "data",
  extensions: ["hcl", "tf"],
  keywords:
    "check data dynamic else for if in import locals module moved output provider removed resource terraform variable",
  types: "any bool list map number object set string tuple",
  constants: "true false null",
  lineComments: ["#", "//"],
  blockComment: ["/*", "*/"],
  quotes: '"',
  stringEscapes: true,
  interpolation: { kind: "dollarBrace", quotes: '"' },
  identContExtra: "-",
});

export default hclLang;
