import {
  blockComment,
  cs,
  defineLang,
  ident,
  lineComment,
  lit,
  number,
  p,
  rule,
  sigilIdent,
  string,
  words,
} from "../dsl/index.ts";

const SCM_CONT = cs.identCont.union("-?!*+/<>=");

const scmTable = words({
  kwd: "define define-syntax define-values define-record-type define-library struct lambda let let* letrec letrec* let-values if when unless cond case match begin do set! quote quasiquote unquote unquote-splicing syntax-rules syntax-case import export library require provide module and or not delay force call-with-current-continuation call/cc values apply",
  const: "else",
});

export default defineLang(
  {
    name: "scheme",
    aliases: ["scm", "racket", "rkt"],
    group: "scripting",
    extensions: ["scm", "ss", "rkt"],
  },
  (g) => {
    const root = g.mode("root");
    const afterOpen = g.mode("afterOpen");

    const shared = [
      lineComment(";"),
      blockComment("#|", "|#", { nested: true }),
      rule(p.seq("#lang", p.span(cs.not("\n"))).emit("section"), { atLineStart: true }),
      string('"', { multiline: true, escape: "backslash" }),
      // Character literal (#\a, #\newline)
      rule(
        p.seq("#\\", p.choice(p.span(cs.identCont, { min: 1 }), p.anyUtf8())).emit("str"),
      ),
      // Booleans (#t, #f, #true, #false)
      rule(
        p.seq("#", p.choice("true", "false", "t", "f"), p.notLook(p.char(SCM_CONT))).emit("const"),
      ),
      // Racket keyword (#:key)
      sigilIdent("#:", { cont: SCM_CONT, emit: "const" }),
      number(),
      lit(["#(", "#'", "`", ",@", ",", "'", "[", "]", "{", "}", ")"], "punct"),
    ];

    root.skipSpaces().rules(
      lit(["(", "["], "punct", { trans: g.push(afterOpen) }),
      ...shared,
      ident({ cont: SCM_CONT, table: scmTable, fallback: "plain" }),
    );

    afterOpen
      .skipSpaces()
      .onDefault(g.popReconsume())
      .rules(
        lit(["(", "["], "punct", { trans: g.push(afterOpen) }),
        lit([")", "]"], "punct", { trans: g.pop() }),
        ident({
          start: cs.identStart.union("+-*/<>=!?"),
          cont: SCM_CONT,
          table: scmTable,
          fallback: "func",
          trans: g.pop(),
        }),
      );
  },
);
