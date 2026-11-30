import { codeLang, type LangSpec } from "../tools/compiler/dsl/index.ts";

const prismaLang: LangSpec = codeLang({
  name: "prisma",
  group: "data",
  extensions: ["prisma"],
  keywords: "datasource enum generator model type view",
  types:
    "BigInt Boolean Bytes DateTime Decimal Float Int Json String Unsupported",
  constants: "true false null",
  typeAfterKeywords: "model enum type view datasource generator",
  lineComments: ["//"],
  blockComment: ["/*", "*/"],
  quotes: '"',
  stringEscapes: true,
  prefixIdent: { prefixes: "@" },
});

export default prismaLang;
