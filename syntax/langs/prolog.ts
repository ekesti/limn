import {
  esc,
  blockComment,
  CODE_OPER,
  cs,
  defineLang,
  ident,
  lineComment,
  lit,
  number,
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
    group: "functional",
    extensions: ["plg", "pro", "prolog"],
  },
  (g) => {
    const root = g.mode("root");
    root.skipSpaces().rules(
      lineComment("%"),
      blockComment("/*", "*/"),
      string('"', { escape: esc.backslash("hex2", "oct3") }),
      string("'", { escape: esc.backslash("hex2", "oct3"), emit: "const" }),
      lit([":-", "?-", "-->", "->", "\\+", "\\==", "\\=", "=@=", "=..", "=:=", "=\\="], "kwd"),
      // Prolog variables start with uppercase letter or underscore.
      ident({ start: cs.upper.union("_"), fallback: "var" }),
      ident({
        start: cs.lower,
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
