import {
  commentEol,
  type LangSpec,
  lit,
  pat,
  PAT_STRICT_NUM,
  patRule,
  quoted,
  spanToEol,
  tr,
} from "../tools/compiler/dsl/index.ts";

const iniLang: LangSpec = {
  name: "ini",
  aliases: ["conf", "cfg", "properties", "dotenv", "env"],
  group: "data",
  extensions: ["ini", "conf", "env"],
  tables: [{ groups: [["const", "true false yes no on off"]] }],
  modes: [
    {
      name: "key",
      skipSpaces: true,
      rules: [
        commentEol(["#", ";"], { atLineStart: true, emitTodo: true }),
        spanToEol("[", "section", { atLineStart: true }),
        patRule(
          { notFirstBytes: " \t\n=:" },
          pat.seq(
            pat.mark(0),
            pat.spanNot("=:\n", 1),
            pat.mark(1),
            pat.look(pat.bytes("=:")),
            pat.emit(0, 1, "prop", { trimRight: true }),
          ),
          { trans: tr.set("val") },
        ),
      ],
    },
    {
      name: "val",
      skipSpaces: true,
      newlineTrans: tr.set("key"),
      rules: [
        lit(["=", ":"], "oper"),
        commentEol(["#", ";"], { boundaryBytes: " \t", emitTodo: true }),
        quoted('"', { escapes: true, emit: "str" }),
        quoted("'", { raw: true, emit: "str" }),
        patRule(
          { notFirstBytes: " \t\n" },
          pat.choice(
            pat.seq(
              pat.mark(0),
              PAT_STRICT_NUM,
              pat.mark(1),
              pat.spanBytes(" \t"),
              pat.atEol(),
              pat.emit(0, 1, "num"),
            ),
            pat.seq(
              pat.mark(0),
              pat.spanNot("\n", 1),
              pat.mark(1),
              pat.emitTable(0, 1, 0, 1, 0, "str", { trimRight: true }),
            ),
          ),
          { trans: tr.set("key") },
        ),
      ],
    },
  ],
};

export default iniLang;
