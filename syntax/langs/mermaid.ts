import {
  esc,
  cs,
  defineLang,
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
    group: "docs",
    extensions: ["mermaid", "mmd"],
  },
  (g) => {
    const root = g.mode("root");
    const label = g.mode("label");

    const shared = [
      lineComment("%%"),
      lit(
        [
          "||--|{",
          "||--o{",
          "}|--||",
          "}o--||",
          "||--||",
          "|o--o|",
          "||..|{",
          "||..o{",
          "}|..||",
          "}o..||",
          "<|--",
          "--|>",
          "<|..",
          "..|>",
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
          "*--",
          "--*",
          "o--",
          "..>",
          "<..",
          ":::",
          "->",
          "||",
          "|{",
          "}|",
          "o{",
          "}o",
          "|o",
          "o|",
        ],
        "oper",
      ),
      // Multiline Mermaid Markdown strings: "`...`"
      rule(p.seq('"`', p.until('`"', { consumeClose: true })).emit("str")),
      string('"', { escape: esc.backslash() }),
      // Flowchart edge labels (`|yes|`, including streaming `-->|chunks`) after ER/class markers.
      rule(
        p
          .seq(
            "|",
            p.notLook(p.char(cs.of("|-{o"))),
            p.span(cs.not("|\n"), { min: 1 }),
            p.opt("|"),
          )
          .emit("str"),
      ),
      lit(["{", "(", "["], "punct", { trans: g.push(label) }),
      lit(["}", ")", "]"], "punct", { trans: g.pop(root) }),
      lit([".", ",", ";", ":"], "punct"),
      lit(["=", "+", "-", "*", "/", "<", ">"], "oper"),
      number(),
    ] as const;

    // Identifier allowing internal hyphens (`xychart-beta`, `stateDiagram-v2`) without eating
    // trailing arrow hyphens in `Alice->>Bob` or `A-->B`.
    const mermaidIdent = (table: typeof mermaidSections, atLineStart = false, requireHit = false) =>
      rule(
        p
          .seq(
            p.char(cs.identStart),
            p.repeat(
              p.choice(
                p.span(cs.identCont, { min: 1 }),
                p.seq("-", p.look(p.char(cs.identCont))),
              ),
            ),
          )
          .classify(table, "plain", requireHit ? { requireHit: true } : undefined),
        atLineStart ? { atLineStart: true } : undefined,
      );

    root
      .skipSpaces()
      .onNewline(g.reset(root))
      .rules(
        ...shared,
        mermaidIdent(mermaidSections, true, true),
        mermaidIdent(mermaidKwds),
      );

    label.skipSpaces().onNewline(g.reset(root)).rules(...shared);
  },
);
