import { esc, codeLang, sigilIdent } from "../dsl/index.ts";

export default codeLang({
  name: "prisma",
  group: "data",
  extensions: ["prisma"],
  afterDot: false,
  rules: [sigilIdent("@@", { emit: "var" })],
  words: {
    keywords: "datasource enum generator model type view",
    types:
      "BigInt Boolean Bytes DateTime Decimal Float Int Json String Unsupported",
    constants: "true false null",
    typeAfter: "model enum type view datasource generator",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [{ quote: '"', escape: esc.backslash("u4") }],
  sigils: { prefixes: "@" },
});
