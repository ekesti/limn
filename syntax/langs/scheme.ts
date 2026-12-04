import { cs, lispLang, lit, p, rule, sigilIdent } from "../dsl/index.ts";

const SCM_CONT = cs.identCont.union("-?!*+/<>=");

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
    // Datum comment (#;) must not trigger `;` line comment
    lit("#;", "cmnt"),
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
