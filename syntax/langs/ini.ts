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
} from "../dsl/index.ts";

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
            pat.token(pat.spanNot("=:\n", 1), "prop", { trimRight: true }),
            pat.look(pat.bytes("=:")),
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
              pat.token(PAT_STRICT_NUM, "num"),
              pat.spanBytes(" \t"),
              pat.atEol(),
            ),
            pat.seq(
              pat.mark("valStart"),
              pat.spanNot("\n", 1),
              pat.mark("valEnd"),
              pat.emitTable(
                "valStart",
                "valEnd",
                "valStart",
                "valEnd",
                0,
                "str",
                { trimRight: true },
              ),
            ),
          ),
          { trans: tr.set("key") },
        ),
      ],
    },
  ],
};

export default iniLang;
