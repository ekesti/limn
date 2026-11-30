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
} from "../dsl/compat-index.ts";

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

const typstShared = (topLevel: boolean) =>
  [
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
        pat.mark("fenceStart"),
        pat.spanBytes("`", 3),
        pat.mark("fenceEnd"),
        pat.emit("fenceStart", "fenceEnd", "kwd"),
        pat.mark("langStart"),
        pat.look(pat.cls(CCBit.IdentStart)),
        pat.spanNot(" \t\r\n`", 1),
        pat.mark("langEnd"),
        pat.emit("langStart", "langEnd", "type"),
        pat.spanBytes(" \t"),
        pat.opt(pat.lit("\r")),
        pat.lit("\n"),
        pat.mark("bodyStart"),
        pat.scanFenceClose("fenceStart", "fenceEnd", 16, "bodyEnd", "closeEnd"),
        pat.embedFirstWord("bodyStart", "bodyEnd", "langStart", "langEnd"),
        pat.emit("bodyEnd", "closeEnd", "kwd"),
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
      topLevel ? { trans: tr.set("stmtCode") } : undefined,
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
  ...typstShared(false),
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
        ...typstShared(true),
        lit(["(", "{", "["], undefined, tr.push("markupNested")),
        lit([")", "}", "]"], undefined, tr.pop("markup")),
        hyphenWord({ prevNot: HYPHEN_IDENT_CONT }),
      ],
    },
    {
      name: "markupNested",
      skipSpaces: true,
      rules: [
        ...typstShared(false),
        lit(["(", "{", "["], undefined, tr.push("markupNested")),
        lit([")", "}", "]"], undefined, tr.pop("markup")),
        hyphenWord({ prevNot: HYPHEN_IDENT_CONT }),
      ],
    },
    {
      name: "markupArg",
      skipSpaces: true,
      rules: [
        ...typstShared(false),
        lit(["(", "{", "["], undefined, tr.push("markupNested")),
        lit([")", "}", "]"], "punct", tr.pop("markup")),
        hyphenWord({ prevNot: HYPHEN_IDENT_CONT }),
      ],
    },
    {
      name: "afterHash",
      defaultTrans: tr.popReconsume(),
      rules: [
        lit(["(", "{"], "punct", tr.set("code")),
        lit(["["], "punct", tr.set("markupNested")),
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
