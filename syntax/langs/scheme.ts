import { cs, lispLang, p, rule, sigilIdent, skip } from "../dsl/index.ts";

const SCM_CONT = cs.identCont.union("-?!*+/<>=");
const scmDiscardSkip = skip().quote('"', { multiline: true }).lineComment(";").blockComment("#|", "|#");

export default lispLang({
  name: "scheme",
  aliases: ["scm", "racket", "rkt"],
  group: "functional",
  extensions: ["scm", "ss", "rkt"],
  words: {
    keywords:
      "define define-syntax define-values define-record-type define-library struct lambda let let* letrec letrec* let-values if when unless cond case match begin do set! quote quasiquote unquote unquote-splicing syntax-rules syntax-case import export library require provide module and or not delay force call-with-current-continuation call/cc values apply",
    constants: "else",
    cont: SCM_CONT,
  },
  openers: ["(", "["],
  closers: [")", "]"],
  blockComment: true,
  rules: [
    rule(p.seq("#lang", p.span(cs.not("\n"))).emit("section"), { atLineStart: true }),
    // Shebang / R6RS `#! ...` comment (e.g. `#!/usr/bin/env racket`, `#! comment`)
    rule(p.seq("#!", p.char(cs.of(" /")), p.span(cs.not("\n"))).emit("cmnt"), {
      atLineStart: true,
    }),
    // Datum comment (`#;form`) comments out the entire following datum.
    rule(
      p
        .seq(
          "#;",
          p.span(cs.allWs),
          p.choice(
            p.seq("(", p.balanced("(", ")", { skip: scmDiscardSkip })),
            p.seq("[", p.balanced("[", "]", { skip: scmDiscardSkip })),
            p.seq("{", p.balanced("{", "}", { skip: scmDiscardSkip })),
            p.seq('"', p.repeat(p.choice(p.seq("\\", p.anyUtf8()), p.span(cs.not('"\\'), { min: 1 }))), p.opt('"')),
            p.span(SCM_CONT.union("#"), { min: 1 }),
          ),
        )
        .emit("cmnt"),
    ),
    // Radix numbers (#xFF, #b1010, #o77, #d123)
    rule(
      p
        .seq(
          "#",
          p.char(cs.of("bBoOdDxX")),
          p.span(cs.hex.union("+-./"), { min: 1 }),
          p.notLook(p.char(SCM_CONT)),
        )
        .emit("num"),
    ),
    // Booleans (#t, #f, #true, #false, case-insensitive)
    rule(
      p
        .seq(
          "#",
          p.choice(p.litFold("true"), p.litFold("false"), p.litFold("t"), p.litFold("f")),
          p.notLook(p.char(SCM_CONT)),
        )
        .emit("const"),
    ),
    // Racket keyword (#:key)
    sigilIdent("#:", { cont: SCM_CONT, emit: "const" }),
  ],
  punct: ["#(", "#'", "`", ",@", ",", "'", "[", "]", "{", "}", ")"],
});
