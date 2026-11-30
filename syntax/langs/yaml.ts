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
} from "../dsl/index.ts";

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
      pat.token(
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
        "prop",
        { trimRight: true },
      ),
      yamlColonAhead,
    ),
    trans ? { trans } : undefined,
  );

const yamlValRule = (notFirst: string, stopExtra: string) =>
  patRule(
    { notFirstBytes: notFirst },
    pat.choice(
      pat.seq(
        pat.token(PAT_STRICT_NUM, "num"),
        pat.choice(
          pat.seq(pat.spanBytes(" \t", 1), pat.look(pat.lit("#"))),
          pat.seq(
            pat.spanBytes(" \t"),
            pat.look(pat.choice(pat.atLimit(), pat.bytes("\n\r" + stopExtra))),
          ),
        ),
      ),
      pat.seq(
        pat.mark("valStart"),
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
        pat.mark("valEnd"),
        pat.emitTable("valStart", "valEnd", "valStart", "valEnd", 0, "str", {
          trimRight: true,
        }),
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
            pat.mark("idStart"),
            pat.mark("idEnd"),
            pat.token(
              pat.seq(
                pat.bytes("|>"),
                pat.choice(
                  pat.seq(
                    pat.mark("idStart"),
                    pat.bytes("123456789"),
                    pat.mark("idEnd"),
                    pat.opt(pat.bytes("-+")),
                  ),
                  pat.seq(
                    pat.bytes("-+"),
                    pat.opt(
                      pat.seq(
                        pat.mark("idStart"),
                        pat.bytes("123456789"),
                        pat.mark("idEnd"),
                      ),
                    ),
                  ),
                  pat.seq(),
                ),
              ),
              "oper",
            ),
            pat.spanBytes(" \t"),
            pat.opt(
              pat.token(pat.seq(pat.lit("#"), pat.spanNot("\n")), "cmnt", {
                todo: true,
              }),
            ),
            pat.opt(pat.lit("\r")),
            pat.lit("\n"),
            pat.scanIndentBlock("bodyStart", "bodyEnd", ["idStart", "idEnd"]),
            pat.emit("bodyStart", "bodyEnd", "str"),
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
