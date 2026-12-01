import {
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
const TOML_NUM_CONT = cs.hex.union("._-:TZ+xob");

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
      string('"', { triple: true, escape: "backslash" }),
      string("'", { triple: true, escape: "none" }),
      string('"', { escape: "backslash" }),
      string("'", { escape: "none" }),
      lit(".", "punct"),
      tomlNumberRule,
      hyphenIdent({ table: tomlVals }),
    ] as const;

    const keyStrings = [
      string('"', { triple: true, escape: "backslash", emit: "prop" }),
      string("'", { triple: true, escape: "none", emit: "prop" }),
      string('"', { escape: "backslash", emit: "prop" }),
      string("'", { escape: "none", emit: "prop" }),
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
        string('"', { escape: "backslash", emit: "section" }),
        string("'", { escape: "none", emit: "section" }),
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
