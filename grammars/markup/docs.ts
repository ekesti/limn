import {
  CCBit,
  commentBlock,
  commentEol,
  hyphenWord,
  type LangSpec,
  lit,
  numberRule,
  pat,
  type PatNode,
  patRule,
  prefixAlpha,
  prefixed,
  prefixHyphen,
  prefixIdent,
  quoted,
  spanToEol,
  tr,
} from "../../tools/compiler/dsl/index.ts";

const HYPHEN_IDENT_CONT = CCBit.IdentCont | CCBit.Hyphen;

const simpleFloatPat: PatNode = pat.token(
  pat.seq(
    pat.span(CCBit.Digit, undefined, 1),
    pat.opt(pat.seq(pat.lit("."), pat.span(CCBit.Digit, undefined, 1))),
  ),
  "num",
);

const mermaidShared = [
  commentEol(["%%"], { emitTodo: true }),
  lit(
    [
      "-.->",
      "<-->",
      "-->>",
      "o--o",
      "x--x",
      "-->",
      "==>",
      "---",
      "->>",
      "--x",
      "-x",
      "--o",
      "-o",
      ":::",
      "->",
    ],
    "oper",
  ),
  quoted('"', { escapes: true, emit: "str" }),
  quoted("'", { escapes: true, emit: "str" }),
  patRule(
    { firstBytes: "|" },
    pat.token(
      pat.seq(
        pat.lit("|"),
        pat.choice(pat.seq(pat.spanNot("|\n"), pat.lit("|")), pat.spanNot("\n", 1)),
      ),
      "str",
    ),
  ),
  lit(["{", "(", "["], "punct", tr.push("label")),
  lit(["}", ")", "]"], "punct", tr.pop("root")),
  lit([".", ",", ";", ":"], "punct"),
  lit(["=", "+", "-", "*", "/", "<", ">"], "oper"),
  numberRule(),
] as const;

const texMathShared = [
  commentEol(["%"], { emitTodo: true }),
  prefixAlpha("\\", { emit: "func" }),
  prefixed("\\", 0, 0, { nextRune: true, emit: "esc" }),
  patRule({ firstCC: CCBit.Digit }, simpleFloatPat),
  lit(["{", "}", "[", "]", "(", ")"], "punct"),
  lit(["^", "_", "+", "-", "=", "<", ">", "*", "/", "&", "|", "!"], "oper"),
] as const;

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

export const DOCS_LANGS: readonly LangSpec[] = [
  {
    name: "mermaid",
    aliases: ["mmd"],
    group: "markup",
    extensions: ["mermaid", "mmd"],
    tables: [
      {
        groups: [
          [
            "section",
            "graph flowchart sequenceDiagram classDiagram stateDiagram stateDiagram-v2 erDiagram gantt pie gitGraph journey mindmap timeline quadrantChart xychart-beta block-beta sankey-beta C4Context C4Container C4Component",
          ],
        ],
      },
      {
        groups: [
          [
            "kwd",
            "subgraph end direction participant actor activate deactivate note loop alt else opt par and critical break rect state class style classDef linkStyle click title section dateFormat axisFormat accTitle accDescr TB TD BT RL LR over left right of as",
          ],
        ],
      },
    ],
    modes: [
      {
        name: "root",
        skipSpaces: true,
        newlineTrans: tr.reset("root"),
        rules: [
          ...mermaidShared,
          hyphenWord({ atLineStart: true, table: 0, requireTableHit: true }),
          hyphenWord({ table: 1 }),
        ],
      },
      {
        name: "label",
        skipSpaces: true,
        newlineTrans: tr.reset("root"),
        rules: [...mermaidShared],
      },
    ],
  },
  {
    name: "tex",
    aliases: ["latex"],
    group: "markup",
    extensions: ["tex", "latex"],
    tables: [
      {
        groups: [
          [
            "section",
            "part chapter section subsection subsubsection paragraph subparagraph title",
          ],
          [
            "kwd",
            "documentclass documentstyle usepackage begin end newcommand renewcommand providecommand def let input include if else fi item label ref eqref pageref cite footnote caption author date maketitle",
          ],
        ],
      },
    ],
    modes: [
      {
        name: "text",
        rules: [
          commentEol(["%"], { emitTodo: true }),
          prefixAlpha("\\", { emit: "func", table: 0 }),
          prefixed("\\", 0, 0, { nextRune: true, emit: "esc" }),
          lit(["$$"], "kwd", tr.push("mathDisplay")),
          lit(["$"], "kwd", tr.push("mathInline")),
          lit(["{", "}", "[", "]", "(", ")"], "punct"),
          lit(["&"], "oper"),
          patRule({ firstCC: CCBit.Digit }, simpleFloatPat, {
            prevNot: CCBit.IdentCont,
          }),
        ],
      },
      {
        name: "mathInline",
        newlineTrans: tr.pop("text"),
        rules: [lit(["$"], "kwd", tr.pop("text")), ...texMathShared],
      },
      {
        name: "mathDisplay",
        rules: [lit(["$$"], "kwd", tr.pop("text")), ...texMathShared],
      },
    ],
  },
  {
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
  },
];
