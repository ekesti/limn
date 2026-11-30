import {
  blockComment,
  CODE_OPER,
  cs,
  defineLang,
  ident,
  lineComment,
  lit,
  number,
  p,
  rule,
  string,
  words,
} from "../dsl/index.ts";

const prologTable = words({
  kwd: "is mod rem div rdiv xor not dynamic multifile discontiguous module use_module ensure_loaded meta_predicate initialization op",
  const: "true false fail repeat nl",
});

export default defineLang(
  {
    name: "prolog",
    aliases: ["plg", "pro"],
    group: "scripting",
    extensions: ["plg", "pro", "prolog"],
  },
  (g) => {
    const root = g.mode("root");
    root.skipSpaces().rules(
      lineComment("%"),
      blockComment("/*", "*/"),
      string('"', { escape: "backslash" }),
      string("'", { escape: "backslash", emit: "const" }),
      lit([":-", "?-", "-->", "->", "\\+", "\\==", "\\=", "=@=", "=..", "=:=", "=\\="], "kwd"),
      // Prolog variables start with uppercase letter or underscore.
      rule(p.seq(p.char(cs.upper.union("_")), p.span(cs.identCont)).emit("var")),
      ident({
        table: prologTable,
        callParen: true,
        fallback: "plain",
      }),
      number(),
      lit(["(", ")", "[", "]", "{", "}", ",", ".", ";", "|", "!"], "punct"),
      lit(CODE_OPER, "oper"),
    );
  },
);
