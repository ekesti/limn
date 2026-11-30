import {
  commentEol,
  type LangSpec,
  lit,
  pat,
  PAT_STRICT_NUM,
  patRule,
  prefixed,
  quoted,
  tr,
  type TransSpec,
} from "../tools/compiler/dsl/index.ts";

const yamlColonAhead = pat.look(
  pat.seq(pat.lit(":"), pat.choice(pat.atLimit(), pat.bytes(" \t\n,}]"))),
);

const yamlQuoted = [
  quoted('"', { emit: "str", escapes: true, colonKey: true }),
  quoted("'", { emit: "str", raw: true, colonKey: true }),
] as const;

const yamlKeyRule = (notFirst: string, stopExtra: string, trans?: TransSpec) =>
  patRule(
    { notFirstBytes: notFirst },
    pat.seq(
      pat.mark(0),
      pat.repeat(
        pat.seq(
          pat.notLook(
            pat.choice(
              pat.bytes("\n\r" + stopExtra),
              yamlColonAhead,
              pat.seq(pat.bytes(" \t"), pat.lit("#")),
            ),
          ),
          pat.notCls(""),
        ),
        1,
      ),
      pat.mark(1),
      yamlColonAhead,
      pat.emit(0, 1, "prop", { trimRight: true }),
    ),
    trans ? { trans } : undefined,
  );

const yamlValRule = (notFirst: string, stopExtra: string) =>
  patRule(
    { notFirstBytes: notFirst },
    pat.choice(
      pat.seq(
        pat.mark(0),
        PAT_STRICT_NUM,
        pat.mark(1),
        pat.choice(
          pat.seq(pat.spanBytes(" \t", 1), pat.look(pat.lit("#"))),
          pat.seq(
            pat.spanBytes(" \t"),
            pat.look(pat.choice(pat.atLimit(), pat.bytes("\n\r" + stopExtra))),
          ),
        ),
        pat.emit(0, 1, "num"),
      ),
      pat.seq(
        pat.mark(0),
        pat.repeat(
          pat.seq(
            pat.notLook(
              pat.choice(
                pat.bytes("\n\r" + stopExtra),
                pat.seq(pat.bytes(" \t"), pat.lit("#")),
              ),
            ),
            pat.notCls(""),
          ),
          1,
        ),
        pat.mark(1),
        pat.emitTable(0, 1, 0, 1, 0, "str", { trimRight: true }),
      ),
    ),
  );

const yamlLang: LangSpec = {
  name: "yaml",
  aliases: ["yml"],
  group: "data",
  extensions: ["yaml", "yml"],
  tables: [
    {
      groups: [
        [
          "const",
          "true false yes no on off null ~ True False Null TRUE FALSE NULL",
        ],
      ],
    },
  ],
  modes: [
    {
      name: "lineStart",
      skipSpaces: true,
      newlineTrans: tr.set("lineStart"),
      defaultTrans: tr.setReconsume("val"),
      rules: [
        commentEol(["#"], { emitTodo: true }),
        lit(["---", "..."], "section", tr.set("val"), {
          atLineStart: true,
          requireSpaceAfter: true,
        }),
        lit(["-"], "oper", tr.set("afterDash"), { requireSpaceAfter: true }),
        yamlKeyRule(" \t\n\r\"'[{", "", tr.set("val")),
      ],
    },
    {
      name: "afterDash",
      skipSpaces: true,
      newlineTrans: tr.set("lineStart"),
      defaultTrans: tr.setReconsume("val"),
      rules: [
        commentEol(["#"], { emitTodo: true }),
        yamlKeyRule(" \t\n\r\"'[{", "", tr.set("val")),
      ],
    },
    {
      name: "val",
      skipSpaces: true,
      newlineTrans: tr.reset("lineStart"),
      rules: [
        commentEol(["#"], { boundaryBytes: " \t\n:", emitTodo: true }),
        ...yamlQuoted,
        prefixed("&", 0, 0, { stopBytes: " \t\n\r,]}", emit: "var" }),
        prefixed("*", 0, 0, { stopBytes: " \t\n\r,]}", emit: "var" }),
        prefixed("!", 0, 0, {
          stopBytes: " \t\n\r",
          requireNonEmptyBody: true,
          emit: "type",
        }),
        lit(["[", "{"], "punct", tr.push("flow")),
        lit(["]", "}", ",", ":"], "punct"),
        patRule(
          { firstBytes: "|>" },
          pat.seq(
            pat.mark(0),
            pat.bytes("|>"),
            pat.choice(
              pat.seq(pat.capRun("123456789", 1, 1), pat.opt(pat.bytes("-+"))),
              pat.seq(pat.bytes("-+"), pat.opt(pat.capRun("123456789", 1, 1))),
              pat.seq(),
            ),
            pat.mark(1),
            pat.spanBytes(" \t"),
            pat.emit(0, 1, "oper"),
            pat.opt(
              pat.seq(
                pat.mark(2),
                pat.lit("#"),
                pat.spanNot("\n"),
                pat.mark(3),
                pat.emit(2, 3, "cmnt", { todo: true }),
              ),
            ),
            pat.opt(pat.lit("\r")),
            pat.lit("\n"),
            pat.scanIndentBlock(4, 5),
            pat.emit(4, 5, "str"),
          ),
          { boundaryBytes: " \t\n:", trans: tr.set("lineStart") },
        ),
        lit(["|", ">"], "oper", undefined, { boundaryBytes: " \t\n:" }),
        yamlValRule(" \t\n\r", ""),
      ],
    },
    {
      name: "flow",
      skipSpaces: true,
      newlineTrans: tr.reset("lineStart"),
      rules: [
        commentEol(["#"], { boundaryBytes: " \t\n:[,{", emitTodo: true }),
        ...yamlQuoted,
        prefixed("&", 0, 0, { stopBytes: " \t\n\r,]}", emit: "var" }),
        prefixed("*", 0, 0, { stopBytes: " \t\n\r,]}", emit: "var" }),
        prefixed("!", 0, 0, {
          stopBytes: " \t\n\r,]}",
          requireNonEmptyBody: true,
          emit: "type",
        }),
        lit(["[", "{"], "punct", tr.push("flow")),
        lit(["]", "}"], "punct", tr.pop("val")),
        lit([",", ":"], "punct"),
        yamlKeyRule(" \t\n\r,]}", ",]}"),
        yamlValRule(" \t\n\r,]}", ",]}"),
      ],
    },
  ],
};

export default yamlLang;
