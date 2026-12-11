import { codeLang, esc, interp, sigilIdent, strSpec } from "../dsl/index.ts";

export default codeLang({
  name: "bicep",
  group: "data",
  extensions: ["bicep", "bicepparam"],
  dotLeadingNumber: false,
  rules: [sigilIdent("@", { emit: "kwd" })],
  words: {
    keywords:
      "param var resource module output targetScope type func metadata import using existing for in if with as from extends assert test",
    types: "string int bool object array any",
    constants: "true false null",
    funcAfter: "func",
    varAfter: "param var",
    typeAliasAfter: "type",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    strSpec("'").triple(),
    strSpec("'").escape(esc.backslash("uBrace")).interp(interp.expr("${")),
  ],
});
