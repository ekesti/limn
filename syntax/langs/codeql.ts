import { codeLang, cs, esc, lit, p, rule, sigilIdent, strSpec } from "../dsl/index.ts";

export default codeLang({
  name: "codeql",
  aliases: ["ql"],
  group: "data",
  extensions: ["ql", "qll"],
  rules: [
    // pragma[inline], pragma[noopt], pragma[nomagic]
    rule(
      p.seq(
        p.lit("pragma").emit("kwd"),
        p.lit("[").emit("punct"),
        p.span(cs.not("]\n"), { min: 1 }).emit("prop"),
        p.lit("]").emit("punct"),
      ),
      { prevNot: cs.identCont },
    ),
    // Database/entity types and annotations (@expr, @stmt, @tag)
    sigilIdent("@", { emit: "prop" }),
    // Module qualifier and multi-character operators
    lit("::", "punct"),
    lit(["<=", ">=", "!="], "oper"),
  ],
  words: {
    keywords:
      "abstract and any as asc avg bindingset by class concat count deprecated desc distinct else exists extends final forall forex from if implies import in instanceof max min module newtype none not or order override pragma predicate private rank result select strictconcat strictcount strictsum sum super then this where",
    types: "boolean date float int string",
    constants: "true false",
    typeAfter: "class extends instanceof newtype",
    typePathSep: "::",
    funcAfter: "predicate",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [strSpec('"').escape(esc.backslash("u4"))],
});
