import { cs, lispLang, p, rule, sigilIdent } from "../dsl/index.ts";

const SCM_CONT = cs.identCont.union("-?!*+/<>=");

export default lispLang({
  name: "scheme",
  aliases: ["scm", "racket", "rkt"],
  group: "scripting",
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
    // Booleans (#t, #f, #true, #false)
    rule(
      p.seq("#", p.choice("true", "false", "t", "f"), p.notLook(p.char(SCM_CONT))).emit("const"),
    ),
    // Racket keyword (#:key)
    sigilIdent("#:", { cont: SCM_CONT, emit: "const" }),
  ],
  punct: ["#(", "#'", "`", ",@", ",", "'", "[", "]", "{", "}", ")"],
});
