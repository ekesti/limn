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
} from "../dsl/index.ts";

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
            pat.embed(pat.spanNot("\n"), { direct: "bash-make" }),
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
            pat.token(pat.spanNot("\n\r:=+?!", 1), "var", { trimRight: true }),
            pat.token(
              pat.choice(
                pat.lit("::="),
                pat.lit(":="),
                pat.lit("+="),
                pat.lit("?="),
                pat.lit("!="),
                pat.lit("="),
              ),
              "oper",
            ),
          ),
          { trans: tr.set("rest") },
        ),
        patRule(
          { notFirstBytes: " \t#\n\r:=" },
          pat.seq(
            pat.token(pat.spanNot("\n\r:=", 1), "section"),
            pat.token(pat.lit(":"), "punct"),
            pat.notLook(pat.lit("=")),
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
