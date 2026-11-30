import {
  balanced,
  CCBit,
  commentEol,
  type LangSpec,
  lit,
  pat,
  patRule,
  tr,
  word,
} from "../tools/compiler/dsl/index.ts";

const makeSpec: LangSpec = {
  name: "make",
  aliases: ["makefile", "mk"],
  group: "shell",
  filenames: ["makefile", "gnumakefile"],
  tables: [
    {
      groups: [
        [
          "kwd",
          "define endef else endif export ifdef ifeq ifndef ifneq include override sinclude unexport vpath .PHONY",
        ],
      ],
    },
  ],
  modes: [
    {
      name: "lineStart",
      newlineTrans: tr.set("lineStart"),
      defaultTrans: tr.setReconsume("rest"),
      rules: [
        patRule(
          { firstBytes: "\t" },
          pat.seq(
            pat.lit("\t"),
            pat.mark(0),
            pat.spanNot("\n"),
            pat.mark(1),
            pat.embedDirect(0, 1, "bash-make"),
          ),
          { atLineStart: true },
        ),
        lit([" "], "plain"),
        commentEol(["#"], { emitTodo: true }),
        word(CCBit.IdentCont, CCBit.IdentCont, {
          extraStartBytes: ".-",
          extraContBytes: ".-",
          table: 0,
          requireTableHit: true,
          trans: tr.set("rest"),
        }),
        patRule(
          { notFirstBytes: " \t#\n\r:=+?!" },
          pat.seq(
            pat.mark(0),
            pat.spanNot("\n\r:=+?!", 1),
            pat.mark(1),
            pat.choice(
              pat.lit("::="),
              pat.lit(":="),
              pat.lit("+="),
              pat.lit("?="),
              pat.lit("!="),
              pat.lit("="),
            ),
            pat.mark(2),
            pat.emit(0, 1, "var", { trimRight: true }),
            pat.emit(1, 2, "oper"),
          ),
          { trans: tr.set("rest") },
        ),
        patRule(
          { notFirstBytes: " \t#\n\r:=" },
          pat.seq(
            pat.mark(0),
            pat.spanNot("\n\r:=", 1),
            pat.mark(1),
            pat.lit(":"),
            pat.notLook(pat.lit("=")),
            pat.mark(2),
            pat.emit(0, 1, "section"),
            pat.emit(1, 2, "punct"),
          ),
          { trans: tr.set("rest") },
        ),
      ],
    },
    {
      name: "rest",
      newlineTrans: tr.set("lineStart"),
      rules: [
        commentEol(["#"], { emitTodo: true }),
        balanced("$(", ")", "var"),
        balanced("${", "}", "var"),
      ],
    },
  ],
};

export default makeSpec;
