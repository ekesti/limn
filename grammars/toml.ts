import {
  CCBit,
  commentEol,
  HEX_BYTES,
  hyphenWord,
  type LangSpec,
  lit,
  pat,
  patRule,
  quoted,
  spanToEol,
  tr,
  word,
} from "../tools/compiler/dsl/index.ts";

const tomlKeyWord = (extra?: Parameters<typeof hyphenWord>[0]) =>
  word(CCBit.IdentStart | CCBit.Digit, CCBit.IdentCont | CCBit.Hyphen, extra);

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

const tomlLang: LangSpec = {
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
};

export default tomlLang;
