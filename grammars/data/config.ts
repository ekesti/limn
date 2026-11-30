import {
  CCBit,
  commentBlock,
  commentEol,
  HEX_BYTES,
  hyphenWord,
  type LangSpec,
  lit,
  numberRule,
  pat,
  PAT_STRICT_NUM,
  patRule,
  prefixed,
  quoted,
  spanToEol,
  tomlKeyWord,
  tr,
  type TransSpec,
} from "../../tools/compiler/dsl/index.ts";

const tomlNumberRule = patRule(
  { firstBytes: "0123456789+-" },
  pat.token(
    pat.seq(
      pat.opt(pat.bytes("+-")),
      pat.cls(CCBit.Digit),
      pat.span(CCBit.Digit, "._-:TZ+xob" + HEX_BYTES),
    ),
    "num",
  ),
);

const tomlValCommon = [
  commentEol(["#"], { emitTodo: true }),
  quoted('"', { triple: true, escapes: true, emit: "str" }),
  quoted("'", { triple: true, raw: true, emit: "str" }),
  quoted('"', { escapes: true, emit: "str" }),
  quoted("'", { raw: true, emit: "str" }),
  lit(["."], "punct"),
  tomlNumberRule,
  hyphenWord({ table: 0 }),
] as const;

const jsonNegNum = (trans?: ReturnType<typeof tr.set>) =>
  patRule(
    { firstBytes: "-" },
    pat.choice(
      pat.token(
        pat.seq(pat.lit("-"), pat.look(pat.cls(CCBit.Digit, ".")), pat.stdNum()),
        "num",
      ),
      pat.token(pat.lit("-"), "oper"),
    ),
    trans ? { trans } : undefined,
  );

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
  jsonNegNum(),
  lit(["{"], "punct", tr.push("objKey")),
  lit(["["], "punct", tr.push("val")),
  lit(["}", "]"], "punct", tr.pop("val")),
  lit([":", ","], "punct"),
  hyphenWord({ afterPat: { kind: "prop", guardBytes: ":", node: pat.lit(":") }, table: 0 }),
] as const;

const yamlColonAhead = pat.look(
  pat.seq(pat.lit(":"), pat.choice(pat.atLimit(), pat.bytes(" \t\n,}]"))),
);

const yamlQuoted = (q: string, raw: boolean) => [
  patRule(
    { firstBytes: q },
    pat.seq(
      pat.mark(0),
      pat.lit(q),
      raw
        ? pat.spanNot(q + "\n")
        : pat.repeat(
            pat.choice(
              pat.spanNot(q + "\\\n", 1),
              pat.seq(pat.lit("\\"), pat.notCls("\n")),
            ),
          ),
      pat.lit(q),
      pat.mark(1),
      pat.look(pat.seq(pat.spanBytes(" \t"), yamlColonAhead)),
      pat.emit(0, 1, "prop"),
    ),
  ),
  quoted(q, { emit: "str", raw, escapes: !raw }),
];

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
          pat.seq(pat.spanBytes(" \t"), pat.look(pat.choice(pat.atLimit(), pat.bytes("\n\r" + stopExtra)))),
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

export const CONFIG_LANGS: readonly LangSpec[] = [
  {
    name: "toml",
    group: "data",
    extensions: ["toml"],
    tables: [
      {
        groups: [
          ["const", "true false"],
          ["num", "inf nan"],
        ],
      },
    ],
    modes: [
      {
        name: "key",
        skipSpaces: true,
        newlineTrans: tr.resetIfEmpty("key"),
        rules: [
          commentEol(["#"], { emitTodo: true }),
          spanToEol("[", "section", {
            atLineStart: true,
            stopBytes: "#",
            trimRight: true,
          }),
          quoted('"', { triple: true, escapes: true, emit: "prop" }),
          quoted("'", { triple: true, raw: true, emit: "prop" }),
          quoted('"', { escapes: true, emit: "prop" }),
          quoted("'", { raw: true, emit: "prop" }),
          lit(["="], "oper", tr.set("val")),
          lit(["["], "punct", tr.push("arr")),
          lit(["{"], "punct", tr.push("inlineKey")),
          lit(["."], "punct"),
          tomlKeyWord({ fallbackKind: "prop" }),
        ],
      },
      {
        name: "val",
        skipSpaces: true,
        newlineTrans: tr.set("key"),
        rules: [
          lit(["="], "oper"),
          lit(["["], "punct", tr.push("arr", "key")),
          lit(["{"], "punct", tr.push("inlineKey", "key")),
          ...tomlValCommon,
        ],
      },
      {
        name: "inlineKey",
        skipSpaces: true,
        rules: [
          commentEol(["#"], { emitTodo: true }),
          quoted('"', { triple: true, escapes: true, emit: "prop" }),
          quoted("'", { triple: true, raw: true, emit: "prop" }),
          quoted('"', { escapes: true, emit: "prop" }),
          quoted("'", { raw: true, emit: "prop" }),
          lit(["="], "oper", tr.set("inlineVal")),
          lit(["}"], "punct", tr.pop("key")),
          lit(["."], "punct"),
          tomlKeyWord({ fallbackKind: "prop" }),
        ],
      },
      {
        name: "inlineVal",
        skipSpaces: true,
        rules: [
          lit([","], "punct", tr.set("inlineKey")),
          lit(["}"], "punct", tr.pop("key")),
          lit(["["], "punct", tr.push("arr")),
          lit(["{"], "punct", tr.push("inlineKey")),
          ...tomlValCommon,
        ],
      },
      {
        name: "arr",
        skipSpaces: true,
        rules: [
          lit(["]"], "punct", tr.pop("key")),
          lit([","], "punct"),
          lit(["["], "punct", tr.push("arr")),
          lit(["{"], "punct", tr.push("inlineKey")),
          ...tomlValCommon,
        ],
      },
    ],
  },
  {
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
          patRule(
            { firstBytes: '"' },
            pat.token(pat.seq(pat.lit('"'), pat.spanNot("\n")), "str"),
            { trans: tr.set("key") },
          ),
          patRule(
            { firstBytes: "'" },
            pat.token(pat.seq(pat.lit("'"), pat.spanNot("\n")), "str"),
            { trans: tr.set("key") },
          ),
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
  },
  {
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
          jsonNegNum(tr.set("objVal")),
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
          jsonNegNum(),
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
  },
  {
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
          ...yamlQuoted('"', false),
          ...yamlQuoted("'", true),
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
              pat.opt(pat.bytes("-+123456789")),
              pat.opt(pat.bytes("-+123456789")),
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
              pat.lit("\n"),
            ),
            { boundaryBytes: " \t\n:", trans: tr.set("blockStart") },
          ),
          lit(["|", ">"], "oper", undefined, { boundaryBytes: " \t\n:" }),
          yamlValRule(" \t\n\r", ""),
        ],
      },
      {
        name: "blockStart",
        defaultTrans: tr.setReconsume("lineStart"),
        rules: [
          patRule(
            { firstBytes: " \t\r\n" },
            pat.seq(pat.spanBytes(" \t\r"), pat.lit("\n")),
          ),
          ...[12, 10, 8, 7, 6, 5, 4, 3, 2, 1].map((k) =>
            patRule(
              { firstBytes: " " },
              pat.seq(
                pat.lit(" ".repeat(k)),
                ...(k === 12
                  ? [pat.spanBytes(" "), pat.notLook(pat.bytes("\r\n"))]
                  : [pat.notLook(pat.bytes(" \r\n"))]),
                pat.mark(0),
                pat.spanNot("\n"),
                pat.mark(1),
                pat.opt(pat.lit("\n")),
                pat.emit(0, 1, "str"),
              ),
              { trans: tr.set(`blockBody_${k}`) },
            ),
          ),
        ],
      },
      ...[12, 10, 8, 7, 6, 5, 4, 3, 2, 1].map((k) => ({
        name: `blockBody_${k}`,
        defaultTrans: tr.setReconsume("lineStart"),
        rules: [
          patRule(
            { firstBytes: " " },
            pat.seq(
              pat.lit(" ".repeat(k)),
              pat.mark(0),
              pat.spanNot("\n"),
              pat.mark(1),
              pat.opt(pat.lit("\n")),
              pat.emit(0, 1, "str"),
            ),
          ),
          patRule(
            { firstBytes: " \t\r\n" },
            pat.seq(pat.spanBytes(" \t\r"), pat.lit("\n")),
          ),
        ],
      })),
      {
        name: "flow",
        skipSpaces: true,
        newlineTrans: tr.reset("lineStart"),
        rules: [
          commentEol(["#"], { boundaryBytes: " \t\n:[,{", emitTodo: true }),
          ...yamlQuoted('"', false),
          ...yamlQuoted("'", true),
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
  },
];
