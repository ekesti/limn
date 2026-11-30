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

const LISP_CONT = cs.identCont.union("-?!*+/<>=");

const lispTable = words({
  foldCase: true,
  kwd: "defun defmacro defvar defparameter defconstant defstruct defclass defgeneric defmethod defpackage in-package lambda let let* flet labels macrolet if when unless cond case ecase typecase progn prog1 prog2 block return return-from tagbody go loop do do* dolist dotimes setq setf psetf quote function values multiple-value-bind handler-case unwind-protect eval-when declare require provide",
  const: "t nil",
});

export default defineLang(
  {
    name: "lisp",
    aliases: ["common-lisp", "cl", "el", "elisp"],
    group: "scripting",
    extensions: ["lisp", "lsp", "cl", "el"],
  },
  (g) => {
    const root = g.mode("root");
    const afterOpen = g.mode("afterOpen");

    const shared = [
      lineComment(";"),
      blockComment("#|", "|#", { nested: true }),
      string('"', { multiline: true, escape: "backslash" }),
      // Character literal (#\a, #\Newline)
      rule(
        p.seq("#\\", p.choice(p.span(cs.identCont, { min: 1 }), p.anyUtf8())).emit("str"),
      ),
      sigilIdent(":", { cont: LISP_CONT, prevNot: LISP_CONT, emit: "const" }),
      number(),
      lit(["#'", "#(", "#'", "`", ",@", ",", "'", ")"], "punct"),
    ];

    root.skipSpaces().rules(
      lit("(", "punct", { trans: g.push(afterOpen) }),
      ...shared,
      ident({ cont: LISP_CONT, table: lispTable, fallback: "plain" }),
    );

    afterOpen
      .skipSpaces()
      .onDefault(g.popReconsume())
      .rules(
        lit("(", "punct", { trans: g.push(afterOpen) }),
        lit(")", "punct", { trans: g.pop() }),
        ident({
          start: cs.identStart.union("+-*/<>=!?"),
          cont: LISP_CONT,
          table: lispTable,
          fallback: "func",
          trans: g.pop(),
        }),
      );
  },
);
