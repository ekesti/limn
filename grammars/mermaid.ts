import {
  commentEol,
  hyphenWord,
  type LangSpec,
  lit,
  numberRule,
  pat,
  patRule,
  quoted,
  tr,
} from "../tools/compiler/dsl/index.ts";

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

const mermaidSpec: LangSpec = {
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
};

export default mermaidSpec;
