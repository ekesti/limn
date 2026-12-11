import { codeLang, esc, lit, sigilIdent, string, strSpec } from "../dsl/index.ts";

export default codeLang({
  name: "cypher",
  aliases: ["cql"],
  group: "data",
  extensions: ["cypher", "cql"],
  rules: [
    // Backtick-escaped identifiers (`order`, `first name`)
    string("`", { escape: esc.doubled, emit: "var" }),
    // Node labels and relationship types (:Person, :ACTED_IN)
    sigilIdent(":", { emit: "type" }),
    // Relationship arrows and multi-character operators
    lit(["->", "<-", "=~", "<>", "<=", ">=", "+="], "oper"),
  ],
  words: {
    foldCase: true,
    keywords:
      "all and any as asc ascending by call case constraint contains count create csv delete desc descending detach distinct drop else end ends exists foreach from headers in index is limit load mandatory match merge none not on optional or order remove return set single skip starts then union unique unwind using when where with xor yield",
    constants: "true false null",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [strSpec('"', "'").escape(esc.backslash("u4", "u8"))],
  sigils: { prefixes: "$" },
});
