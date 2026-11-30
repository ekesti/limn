import {
  CCBit,
  commentEol,
  type LangSpec,
  lit,
  nextRuneRule,
  patRule,
  prefixAlpha,
  SIMPLE_FLOAT_PAT,
  tr,
} from "../tools/compiler/dsl/index.ts";

const texMathShared = [
  commentEol(["%"], { emitTodo: true }),
  prefixAlpha("\\", { emit: "func" }),
  nextRuneRule("\\", "esc"),
  patRule({ firstCC: CCBit.Digit }, SIMPLE_FLOAT_PAT),
  lit(["{", "}", "[", "]", "(", ")"], "punct"),
  lit(["^", "_", "+", "-", "=", "<", ">", "*", "/", "&", "|", "!"], "oper"),
] as const;

const texSpec: LangSpec = {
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
        nextRuneRule("\\", "esc"),
        lit(["$$"], "kwd", tr.push("mathDisplay")),
        lit(["$"], "kwd", tr.push("mathInline")),
        lit(["{", "}", "[", "]", "(", ")"], "punct"),
        lit(["&"], "oper"),
        patRule({ firstCC: CCBit.Digit }, SIMPLE_FLOAT_PAT, {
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
};

export default texSpec;
