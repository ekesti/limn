import {
  cs,
  defineLang,
  esc,
  lineComment,
  lit,
  number,
  p,
  rule,
  sigil,
  string,
  words,
} from "../dsl/index.ts";

const GHERKIN_SECTIONS = words({
  section: "Feature Rule Background Scenario Examples Scenarios",
});

const GHERKIN_STEPS = words({
  kwd: "Given When Then And But",
});

export default defineLang(
  {
    name: "gherkin",
    aliases: ["cucumber"],
    group: "docs",
    extensions: ["feature"],
  },
  (g) => {
    const lineStart = g.mode("lineStart");
    const inline = g.mode("inline");

    lineStart
      .skipSpaces()
      .onNewline(g.to(lineStart))
      .onDefault(g.toReconsume(inline))
      .rules(
        lineComment("#"),
        // Triple-quoted and backtick docstrings
        string('"', { triple: true, multiline: true, escape: esc.backslash(), trans: g.to(inline) }),
        string("`", { triple: true, multiline: true, escape: esc.none, trans: g.to(inline) }),
        // @tag annotations
        sigil("@", { cont: cs.not(cs.allWs, "@"), requireBody: true, emit: "prop", trans: g.to(inline) }),
        // Multi-word section headers before single-word headers
        rule(
          p.choice("Scenario Template:", "Scenario Outline:").emit("section"),
          { trans: g.to(inline) },
        ),
        rule(
          p.classifySpan(
            (key) => p.seq(key(p.span(cs.alpha, { min: 1 })), ":"),
            GHERKIN_SECTIONS,
            "plain",
            { requireHit: true },
          ),
          { trans: g.to(inline) },
        ),
        // Step keywords at line start
        rule(
          p.seq(
            p.span(cs.alpha, { min: 1 }).classify(GHERKIN_STEPS, "plain", { requireHit: true }),
            p.look(p.choice(p.char(cs.ws), p.atEol())),
          ),
          { trans: g.to(inline) },
        ),
        rule(
          p.seq(p.lit("*").emit("kwd"), p.look(p.choice(p.char(cs.ws), p.atEol()))),
          { trans: g.to(inline) },
        ),
        // Data table rows
        lit("|", "punct", { trans: g.to(inline) }),
      );

    inline.onNewline(g.to(lineStart)).rules(
      // Subsequent @tags on a tag line (require leading whitespace so emails stay plain)
      sigil("@", { cont: cs.not(cs.allWs, "@"), requireBody: true, emit: "prop", prevIn: cs.ws }),
      // Outline <placeholder>
      rule(p.seq("<", p.span(cs.not("<>\n"), { min: 1 }), ">").emit("var")),
      // Double-quoted strings
      string('"', { escape: esc.backslash() }),
      // Single-quoted strings (skip English apostrophes like user's)
      rule(
        p
          .seq(
            "'",
            p.repeat(p.choice(p.seq("\\", p.char(cs.not("\n"))), p.char(cs.not("'\n")))),
            "'",
          )
          .emit("str"),
        { prevNot: cs.alpha },
      ),
      number({ prevNot: cs.identCont }),
      lit("|", "punct"),
    );
  },
);
