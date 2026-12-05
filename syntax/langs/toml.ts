import {
  esc,
  cs,
  defineLang,
  hyphenIdent,
  ident,
  lineComment,
  lit,
  p,
  rule,
  string,
  words,
} from "../dsl/index.ts";

const tomlVals = words({ const: "true false", num: "inf nan" });
const TOML_KEY_START = cs.identStart.union(cs.digit, "-");
const TOML_NUM_CONT = cs.hex.union("._-:TZtz+xob");

const tomlNumberRule = rule(
  p
    .choice(
      p.seq(p.opt(p.char(cs.of("+-"))), p.char(cs.digit), p.span(TOML_NUM_CONT)),
      p.seq(p.char(cs.of("+-")), p.choice("inf", "nan"), p.notLook(p.char(cs.hyphenIdent))),
    )
    .emit("num"),
);

export default defineLang(
  {
    name: "toml",
    group: "data",
    extensions: ["toml"],
  },
  (g) => {
    const key = g.mode("key");
    const tableHeader = g.mode("tableHeader");
    const val = g.mode("val");
    const inlineKey = g.mode("inlineKey");
    const inlineVal = g.mode("inlineVal");
    const arr = g.mode("arr");

    const valCommon = [
      lineComment("#"),
      string('"', { triple: true, escape: esc.backslash("hex2", "u4", "u8") }),
      string("'", { triple: true, escape: esc.none }),
      string('"', { escape: esc.backslash("hex2", "u4", "u8") }),
      string("'", { escape: esc.none }),
      lit(".", "punct"),
      tomlNumberRule,
      hyphenIdent({ table: tomlVals }),
    ] as const;

    const keyStrings = [
      string('"', { triple: true, escape: esc.backslash("hex2", "u4", "u8"), emit: "prop" }),
      string("'", { triple: true, escape: esc.none, emit: "prop" }),
      string('"', { escape: esc.backslash("hex2", "u4", "u8"), emit: "prop" }),
      string("'", { escape: esc.none, emit: "prop" }),
    ] as const;

    key.skipSpaces().rules(
      lineComment("#"),
      lit(["[[", "["], "punct", { atLineStart: true, trans: g.to(tableHeader) }),
      ...keyStrings,
      lit("=", "oper", { trans: g.to(val) }),
      lit("[", "punct", { trans: g.push(arr) }),
      lit("{", "punct", { trans: g.push(inlineKey) }),
      lit(".", "punct"),
      ident({ start: TOML_KEY_START, cont: cs.hyphenIdent, fallback: "prop" }),
    );

    tableHeader
      .skipSpaces()
      .onNewline(g.to(key))
      .rules(
        lit(["]]", "]"], "punct", { trans: g.to(key) }),
        string('"', { escape: esc.backslash("hex2", "u4", "u8"), emit: "section" }),
        string("'", { escape: esc.none, emit: "section" }),
        lit(".", "punct"),
        ident({ start: TOML_KEY_START, cont: cs.hyphenIdent, fallback: "section" }),
      );

    val
      .skipSpaces()
      .onNewline(g.to(key))
      .rules(
        lit("=", "oper"),
        lit("[", "punct", { trans: g.push(arr, { returnTo: key }) }),
        lit("{", "punct", { trans: g.push(inlineKey, { returnTo: key }) }),
        ...valCommon,
      );

    inlineKey.skipSpaces().rules(
      lineComment("#"),
      ...keyStrings,
      lit("=", "oper", { trans: g.to(inlineVal) }),
      lit("}", "punct", { trans: g.pop(key) }),
      lit(".", "punct"),
      ident({ start: TOML_KEY_START, cont: cs.hyphenIdent, fallback: "prop" }),
    );

    inlineVal.skipSpaces().rules(
      lit(",", "punct", { trans: g.to(inlineKey) }),
      lit("}", "punct", { trans: g.pop(key) }),
      lit("[", "punct", { trans: g.push(arr) }),
      lit("{", "punct", { trans: g.push(inlineKey) }),
      ...valCommon,
    );

    arr.skipSpaces().rules(
      lit("]", "punct", { trans: g.pop(key) }),
      lit(",", "punct"),
      lit("[", "punct", { trans: g.push(arr) }),
      lit("{", "punct", { trans: g.push(inlineKey) }),
      ...valCommon,
    );
  },
);
