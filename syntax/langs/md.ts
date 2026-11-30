import {
  blockComment,
  cs,
  defineLang,
  lineSpan,
  lit,
  nextRune,
  p,
  rule,
  type SyntaxRule,
} from "../dsl/index.ts";
import type { TokenKey } from "../../tools/compiler/ir.ts";

export default defineLang(
  {
    name: "md",
    aliases: ["markdown"],
    group: "markup",
    extensions: ["md", "markdown"],
  },
  (g) => {
    const lineStart = g.mode("lineStart");
    const lineAfterIndent = g.mode("lineAfterIndent");
    const inline = g.mode("inline");

    const mdFence = (ch: "`" | "~") =>
      p.fenced({
        indent: p.span(cs.of(" "), { max: 3 }),
        fence: p.span(cs.of(ch), { min: 3 }),
        afterFence:
          ch === "`" ? p.notLook(p.seq(p.span(cs.not("\n`")), "`")) : undefined,
        info: (lang) =>
          p.seq(p.span(cs.ws), lang(p.span(cs.not(" \t,\n{"))), p.span(cs.not("\n"))),
        infoKind: "type",
        maxLead: 3,
        fenceKind: "kwd",
        trailingNewline: true,
      });

    lineStart
      .onNewline(g.to(lineStart))
      .onDefault(g.toReconsume(lineAfterIndent))
      .rules(
        rule(
          p.seq(
            p.atStart(),
            p.lit("---").emit("section"),
            p.choice(p.atLimit(), p.look(p.char(cs.of("\r\n")))),
            p.opt("\r"),
            "\n",
            p.until("\n---", { body: { embedLookup: "yaml" } }),
            "\n",
            p.lit("---").emit("section"),
            p.choice(p.atLimit(), p.look(p.char(cs.of("\r\n")))),
          ),
          { atLineStart: true },
        ),
        rule(mdFence("`"), { atLineStart: true }),
        rule(mdFence("~"), { atLineStart: true }),
        lit(["   ", "  ", " "], "plain", { trans: g.to(lineAfterIndent) }),
      );

    lineAfterIndent
      .onNewline(g.to(lineStart))
      .onDefault(g.toReconsume(inline))
      .rules(
        lineSpan("#", "section", {
          repeatPrefix: true,
          maxRepeat: 6,
          requireSpaceAfter: true,
        }),
        rule(
          p
            .choice(
              ...["-", "*", "_"].map((ch) =>
                p.seq(
                  ch,
                  p.span(cs.ws),
                  ch,
                  p.span(cs.ws),
                  ch,
                  p.span(cs.ws.union(ch)),
                  p.atEol(),
                ),
              ),
            )
            .emit("cmnt"),
        ),
        lineSpan(">", "cmnt"),
        rule(
          p.seq(
            p.char(cs.of("-*+")).emit("oper"),
            " ",
            p.seq("[", p.char(cs.of(" xX")), "]").emit("const"),
            p.look(p.choice(p.atEol(), " ")),
          ),
          { trans: g.to(inline) },
        ),
        lit(["-", "*", "+"], "oper", { nextIn: cs.of(" "), trans: g.to(inline) }),
        rule(
          p.seq(
            p.seq(p.span(cs.digit, { min: 1 }), p.char(cs.of(".)"))).emit("oper"),
            " ",
          ),
          { trans: g.to(inline) },
        ),
        rule(
          p.seq(
            p.seq("[", p.span(cs.not("]\n"), { min: 1 }), "]").emit("func"),
            p.lit(":").emit("punct"),
            p.span(cs.ws, { min: 1 }),
            p.span(cs.not(" \t\r\n"), { min: 1 }).emit("str"),
          ),
          { trans: g.to(inline) },
        ),
      );

    inline.onNewline(g.to(lineStart)).rules(
      blockComment("<!--", "-->"),
      lit("\\", "plain", { nextIn: cs.of("\n") }),
      nextRune("\\", "esc"),
      rule(p.inlineDelim({ delim: p.span(cs.of("`"), { min: 1 }), emit: "str" })),
      rule(
        p
          .seq(
            "***",
            p.choice(
              p.seq(
                p.notLook(p.char(cs.of(" *\t\n"))),
                p.repeat(
                  p.choice(
                    p.span(cs.not("*\n"), { min: 1 }),
                    p.seq("**", p.notLook("*")),
                    p.seq("*", p.notLook("*")),
                  ),
                  1,
                ),
                "***",
              ),
              p.seq(p.char(cs.not(" *\t\n")), p.span(cs.not("\n"))),
            ),
          )
          .emit("kwd"),
      ),
      ...(["*", "~"] as const).map((q): SyntaxRule => {
        const dd = q + q;
        const kind: TokenKey = q === "*" ? "kwd" : "del";
        return rule(
          p
            .seq(
              dd,
              p.choice(
                p.seq(
                  p.notLook(dd),
                  p.char(cs.not("\n")),
                  p.repeat(
                    p.choice(
                      p.span(cs.not(q + "\n"), { min: 1 }),
                      p.seq(q, p.notLook(q)),
                    ),
                  ),
                  dd,
                ),
                // Streaming fallback: highlight unclosed **bold / ~~strike to EOL.
                p.seq(p.char(cs.not(" \t\n" + q)), p.span(cs.not("\n"))),
              ),
            )
            .emit(kind),
        );
      }),
      rule(
        p
          .seq(
            "___",
            p.notLook(p.char(cs.of(" _\t\n"))),
            p.repeat(
              p.choice(
                p.span(cs.not("_\n"), { min: 1 }),
                p.seq("__", p.notLook("_")),
                p.seq("_", p.notLook("_")),
              ),
              1,
            ),
            "___",
            p.notLook(p.char(cs.identCont)),
          )
          .emit("kwd"),
        { prevNot: cs.identCont },
      ),
      rule(
        p
          .seq(
            "__",
            p.notLook(p.char(cs.of(" _\t\n"))),
            p.repeat(
              p.choice(
                p.span(cs.not("_\n"), { min: 1 }),
                p.seq("_", p.notLook("_")),
              ),
              1,
            ),
            "__",
            p.notLook(p.char(cs.identCont)),
          )
          .emit("kwd"),
        { prevNot: cs.identCont },
      ),
      rule(
        p
          .seq(
            "*",
            p.choice(
              p.seq(p.notLook(p.char(cs.of(" *\t\n"))), p.span(cs.not("*\n"), { min: 1 }), "*"),
              // Streaming fallback: highlight unclosed *italic to EOL.
              p.seq(p.char(cs.not(" *\t\n")), p.span(cs.not("\n"))),
            ),
          )
          .emit("type"),
        { prevNot: cs.identCont },
      ),
      rule(
        p
          .seq(
            "_",
            p.notLook(p.char(cs.of(" _\t\n"))),
            p.span(cs.not("_\n"), { min: 1 }),
            "_",
            p.notLook(p.char(cs.identCont)),
          )
          .emit("type"),
        { prevNot: cs.identCont },
      ),
      rule(
        p.seq(
          p.seq(p.opt("!"), "[", p.span(cs.not("]\n")), "]").emit("func"),
          p.choice(
            p.seq(
              p.lit("(").emit("punct"),
              p.span(cs.not(")\n")).emit("str"),
              p.opt(p.lit(")").emit("punct")),
            ),
            p.seq("[", p.span(cs.not("]\n")), "]").emit("type"),
          ),
        ),
      ),
      lit("|", "punct"),
    );
  },
);
