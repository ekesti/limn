import {
  commentBlock,
  commentEol,
  hyphenWord,
  type LangSpec,
  lit,
  negNumRule,
  numberRule,
  pat,
  quoted,
  tr,
} from "../tools/compiler/dsl/index.ts";

const jsonCmnt = [
  commentEol(["//"], { emitTodo: false }),
  commentBlock("/*", "*/", { emitTodo: false }),
] as const;

const jsonValStrings = [
  quoted('"', { escapes: true, emit: "str", colonKey: true }),
  quoted("'", { escapes: true, emit: "str", colonKey: true }),
] as const;

const jsonValTail = [
  numberRule(),
  negNumRule(),
  lit(["{"], "punct", tr.push("objKey")),
  lit(["["], "punct", tr.push("val")),
  lit(["}", "]"], "punct", tr.pop("val")),
  lit([":", ","], "punct"),
  hyphenWord({ afterPat: { kind: "prop", guardBytes: ":", node: pat.lit(":") }, table: 0 }),
] as const;

const jsonLang: LangSpec = {
  name: "json",
  aliases: ["jsonc", "json5", "jsonl", "ndjson"],
  group: "data",
  extensions: ["json", "jsonc", "json5"],
  tables: [{ groups: [["const", "true false null Infinity NaN"]] }],
  modes: [
    {
      name: "val",
      skipSpaces: true,
      rules: [...jsonCmnt, ...jsonValStrings, ...jsonValTail],
    },
    {
      name: "objKey",
      skipSpaces: true,
      rules: [
        ...jsonCmnt,
        quoted('"', { escapes: true, emit: "prop", trans: tr.set("objVal") }),
        quoted("'", { escapes: true, emit: "prop", trans: tr.set("objVal") }),
        numberRule({ trans: tr.set("objVal") }),
        negNumRule({ trans: tr.set("objVal") }),
        lit([":"], "punct", tr.set("objVal")),
        lit(["{"], "punct", tr.push("objKey", "objVal")),
        lit(["["], "punct", tr.push("val", "objVal")),
        lit(["}", "]"], "punct", tr.pop("val")),
        lit([","], "punct"),
        hyphenWord({
          afterPat: { kind: "prop", guardBytes: ":", node: pat.lit(":") },
          table: 0,
          fallbackKind: "prop",
          trans: tr.set("objVal"),
        }),
      ],
    },
    {
      name: "objVal",
      skipSpaces: true,
      rules: [
        ...jsonCmnt,
        ...jsonValStrings,
        numberRule(),
        negNumRule(),
        lit([","], "punct", tr.set("objKey")),
        lit(["{"], "punct", tr.push("objKey")),
        lit(["["], "punct", tr.push("val")),
        lit(["}", "]"], "punct", tr.pop("val")),
        lit([":"], "punct"),
        hyphenWord({
          afterPat: { kind: "prop", guardBytes: ":", node: pat.lit(":") },
          table: 0,
        }),
      ],
    },
  ],
};

export default jsonLang;
