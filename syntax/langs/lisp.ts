import { cs, lispLang, sigilIdent } from "../dsl/index.ts";

const LISP_CONT = cs.identCont.union("-?!*+/<>=");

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
    cont: LISP_CONT,
  },
  blockComment: true,
  rules: [sigilIdent(":", { cont: LISP_CONT, prevNot: LISP_CONT, emit: "const" })],
  punct: ["#'", "#(", "`", ",@", ",", "'", ")"],
});
