import { cs, lispLang, p, rule, sigilIdent, words } from "../dsl/index.ts";

const LISP_CONT = cs.identCont.union("-?!*+/<>=:");
const lambdaListKwds = words({
  foldCase: true,
  kwd: "optional rest key body allow-other-keys aux whole environment",
});

export default lispLang({
  name: "lisp",
  aliases: ["common-lisp", "cl", "el", "elisp"],
  group: "functional",
  extensions: ["lisp", "lsp", "cl", "el"],
  words: {
    foldCase: true,
    keywords:
      "defun defmacro defvar defparameter defconstant defstruct defclass defgeneric defmethod defpackage in-package lambda let let* flet labels macrolet if when unless cond case ecase typecase progn prog1 prog2 block return return-from tagbody go loop do do* dolist dotimes setq setf psetf quote function values multiple-value-bind handler-case unwind-protect eval-when declare require provide",
    constants: "t nil",
    funcAfter: "defun defmacro defgeneric defmethod",
    constAfter: "defconstant",
    typeAfter: "defstruct defclass",
    cont: LISP_CONT,
  },
  blockComment: true,
  rules: [
    // Emacs Lisp character literals (`?\"`, `?a`, `?\n`) before `"` string opener
    rule(
      p
        .seq(
          "?",
          p.choice(p.seq("\\", p.anyUtf8()), p.char(cs.nonSpace)),
        )
        .emit("str"),
      { prevIn: cs.allWs.union("([{'`,") },
    ),
    // Radix numbers (#xFF, #b1010, #o77)
    rule(
      p
        .seq(
          "#",
          p.char(cs.of("bBoOxX")),
          p.span(cs.hex.union("+-"), { min: 1 }),
          p.notLook(p.char(LISP_CONT)),
        )
        .emit("num"),
    ),
    // Lambda-list keywords (&optional, &rest, &key, &body, ...)
    sigilIdent("&", { cont: LISP_CONT, table: lambdaListKwds, emit: "var" }),
    // Pipe-escaped symbol (|my symbol|)
    rule(
      p
        .seq("|", p.repeat(p.choice(p.seq("\\", p.char(cs.any)), p.span(cs.not("|\\"), { min: 1 }))), p.opt("|"))
        .emit("var"),
    ),
    sigilIdent(":", { cont: LISP_CONT, prevNot: LISP_CONT, emit: "const" }),
  ],
  punct: ["#'", "#(", "`", ",@", ",", "'", ")"],
});
