import {
  type LangSpec,
  lit,
  spanToEol,
  tr,
} from "../tools/compiler/dsl/index.ts";

const diffSpec: LangSpec = {
  name: "diff",
  aliases: ["patch"],
  group: "shell",
  extensions: ["diff", "patch"],
  tables: [],
  modes: [
    {
      name: "root",
      rules: [
        spanToEol("diff ", "section", { atLineStart: true }),
        spanToEol("index ", "section", { atLineStart: true }),
        spanToEol("--- ", "section", { atLineStart: true }),
        spanToEol("+++ ", "section", { atLineStart: true }),
        lit(["@@ "], "kwd", tr.set("hunkHead"), { atLineStart: true }),
        spanToEol("+", "ins", { atLineStart: true }),
        spanToEol("-", "del", { atLineStart: true }),
      ],
    },
    {
      name: "hunkHead",
      defaultKind: "kwd",
      newlineTrans: tr.set("root"),
      rules: [lit([" @@"], "kwd", tr.set("hunkTail"))],
    },
    {
      name: "hunkTail",
      defaultKind: "cmnt",
      newlineTrans: tr.set("root"),
      rules: [],
    },
  ],
};

export default diffSpec;
