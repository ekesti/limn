import {
  cs,
  defineLang,
  hyphenIdent,
  lineComment,
  lit,
  number,
  p,
  rule,
  string,
  words,
} from "../dsl/index.ts";

const mermaidSections = words({
  section:
    "graph flowchart sequenceDiagram classDiagram stateDiagram stateDiagram-v2 erDiagram gantt pie gitGraph journey mindmap timeline quadrantChart xychart-beta block-beta sankey-beta C4Context C4Container C4Component",
});
const mermaidKwds = words({
  kwd: "subgraph end direction participant actor activate deactivate note loop alt else opt par and critical break rect state class style classDef linkStyle click title section dateFormat axisFormat accTitle accDescr TB TD BT RL LR over left right of as",
});

export default defineLang(
  {
    name: "mermaid",
    aliases: ["mmd"],
    group: "markup",
    extensions: ["mermaid", "mmd"],
  },
  (g) => {
    const root = g.mode("root");
    const label = g.mode("label");

    const shared = [
      lineComment("%%"),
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
      string('"', { escape: "backslash" }),
      string("'", { escape: "backslash" }),
      rule(
        p
          .seq(
            "|",
            p.choice(p.seq(p.span(cs.not("|\n")), "|"), p.span(cs.not("\n"), { min: 1 })),
          )
          .emit("str"),
      ),
      lit(["{", "(", "["], "punct", { trans: g.push(label) }),
      lit(["}", ")", "]"], "punct", { trans: g.pop(root) }),
      lit([".", ",", ";", ":"], "punct"),
      lit(["=", "+", "-", "*", "/", "<", ">"], "oper"),
      number(),
    ] as const;

    root
      .skipSpaces()
      .onNewline(g.reset(root))
      .rules(
        ...shared,
        hyphenIdent({
          atLineStart: true,
          table: mermaidSections,
          requireTableHit: true,
        }),
        hyphenIdent({ table: mermaidKwds }),
      );

    label.skipSpaces().onNewline(g.reset(root)).rules(...shared);
  },
);
