import {
  CCBit,
  commentBlock,
  commentEol,
  HYPHEN_IDENT_CONT,
  hyphenWord,
  type LangSpec,
  lit,
  numberRule,
  pat,
  patRule,
  prefixHyphen,
  quoted,
  spanToEol,
  tr,
} from "../tools/compiler/dsl/index.ts";

const typstKwds = [
  "let",
  "set",
  "show",
  "import",
  "include",
  "if",
  "else",
  "for",
  "in",
  "while",
  "break",
  "continue",
  "return",
  "and",
  "or",
  "not",
  "as",
  "context",
] as const;
const typstConsts = ["true", "false", "none", "auto"] as const;

const typstShared = [
  spanToEol("=", "section", {
    atLineStart: true,
    repeatPrefix: true,
    requireSpaceAfter: true,
  }),
  commentEol(["//"], { emitTodo: true }),
  commentBlock("/*", "*/", { emitTodo: true, nested: true }),
  patRule(
    { firstBytes: "`" },
    pat.seq(
      pat.mark(0),
      pat.capRun("`", 3),
      pat.mark(1),
      pat.look(pat.cls(CCBit.IdentStart)),
      pat.spanNot(" \t\r\n`", 1),
      pat.mark(2),
      pat.spanBytes(" \t"),
      pat.opt(pat.lit("\r")),
      pat.lit("\n"),
      pat.mark(3),
      pat.scanCapClose(16, 4, 5),
      pat.emit(0, 1, "kwd"),
      pat.emit(1, 2, "type"),
      pat.embedFirstWord(3, 4, 1, 2),
      pat.emit(4, 5, "kwd"),
    ),
  ),
  quoted("`", { triple: true, multiline: true, raw: true, emit: "str" }),
  quoted("`", { multiline: true, raw: true, emit: "str" }),
  quoted('"', { multiline: true, escapes: true, emit: "str" }),
  lit(["$"], "kwd", tr.push("math")),
  prefixHyphen("@", { emit: "var" }),
  patRule(
    { firstBytes: "#" },
    pat.token(
      pat.seq(
        pat.lit("#"),
        pat.choice(...typstKwds.map((k) => pat.lit(k))),
        pat.notLook(pat.cls(HYPHEN_IDENT_CONT)),
      ),
      "kwd",
    ),
    { trans: tr.resetIfEmpty("stmtCode") },
  ),
  patRule(
    { firstBytes: "#" },
    pat.token(
      pat.seq(
        pat.lit("#"),
        pat.choice(...typstConsts.map((k) => pat.lit(k))),
        pat.notLook(pat.cls(HYPHEN_IDENT_CONT)),
      ),
      "const",
    ),
  ),
  prefixHyphen("#", {
    emit: "func",
    table: 0,
    trans: tr.push("afterHash"),
  }),
  lit(["#"], "kwd", tr.push("afterHash")),
] as const;

const typstCodeShared = [
  ...typstShared,
  lit(["(", "{"], "punct", tr.push("code")),
  lit(["["], "punct", tr.push("markupArg")),
  lit([")", "}", "]"], "punct", tr.pop("markup")),
  hyphenWord({
    prevNot: HYPHEN_IDENT_CONT,
    table: 0,
    callParenSpaces: true,
  }),
  patRule(
    { firstCC: CCBit.Digit },
    pat.token(
      pat.seq(
        pat.stdNum(),
        pat.opt(
          pat.choice(
            ...["pt", "mm", "cm", "in", "em", "fr", "deg", "rad", "%"].map((u) => pat.lit(u)),
          ),
        ),
      ),
      "num",
    ),
    { prevNot: HYPHEN_IDENT_CONT },
  ),
  lit([".", ",", ":"], "punct"),
  lit(["+", "-", "*", "/", "=", "<", ">", "!", "&", "|"], "oper"),
] as const;

const typstSpec: LangSpec = {
  name: "typst",
  aliases: ["typ"],
  group: "markup",
  extensions: ["typ", "typst"],
  tables: [
    {
      groups: [
        ["kwd", typstKwds.join(" ")],
        ["const", typstConsts.join(" ")],
      ],
    },
  ],
  modes: [
    {
      name: "markup",
      skipSpaces: true,
      rules: [
        ...typstShared,
        lit(["(", "{", "["], undefined, tr.push("markup")),
        lit([")", "}", "]"], undefined, tr.pop("markup")),
        hyphenWord({ prevNot: HYPHEN_IDENT_CONT }),
      ],
    },
    {
      name: "markupArg",
      skipSpaces: true,
      rules: [
        ...typstShared,
        lit(["(", "{", "["], undefined, tr.push("markup")),
        lit([")", "}", "]"], "punct", tr.pop("markup")),
        hyphenWord({ prevNot: HYPHEN_IDENT_CONT }),
      ],
    },
    {
      name: "afterHash",
      defaultTrans: tr.popReconsume(),
      rules: [
        lit(["(", "{"], "punct", tr.set("code")),
        lit(["["], "punct", tr.set("markup")),
      ],
    },
    {
      name: "code",
      skipSpaces: true,
      rules: [lit([";"], "punct"), ...typstCodeShared],
    },
    {
      name: "stmtCode",
      skipSpaces: true,
      newlineTrans: tr.set("markup"),
      rules: [lit([";"], "punct", tr.set("markup")), ...typstCodeShared],
    },
    {
      name: "math",
      rules: [
        lit(["$"], "kwd", tr.pop("markup")),
        commentEol(["//"], { emitTodo: true }),
        quoted('"', { multiline: true, escapes: true, emit: "str" }),
        numberRule(),
        hyphenWord({ callParenSpaces: true, fallbackKind: "var" }),
        lit(
          ["^", "_", "+", "-", "=", "<", ">", "*", "/", "&", "|", "!"],
          "oper",
        ),
        lit(["(", ")", "[", "]", "{", "}", ",", ";"], "punct"),
      ],
    },
  ],
};

export default typstSpec;
