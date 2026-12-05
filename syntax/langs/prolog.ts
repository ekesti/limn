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
    group: "functional",
    extensions: ["plg", "pro", "prolog"],
  },
  (g) => {
    const root = g.mode("root");
    root.skipSpaces().rules(
      lineComment("%"),
      blockComment("/*", "*/", { nested: true }),
      // ISO Prolog character-code literal (`0'a`, `0'"`, `0''`, `0'\n`)
      rule(
        p
          .seq(
            "0'",
            p.choice(
              p.seq(p.look("\\"), p.escape(esc.backslash("hex2", "oct3"))),
              p.seq(p.notLook("\n"), p.anyUtf8()),
            ),
          )
          .emit("num"),
        { prevNot: cs.identCont },
      ),
      string('"', { escape: esc.backslash("hex2", "oct3") }),
      string("`", { escape: esc.backslash("hex2", "oct3") }),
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
