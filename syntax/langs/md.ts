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
    aliases: ["markdown", "mdx"],
    group: "docs",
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
          p.seq(p.span(cs.ws), lang(p.span(cs.not(" \t,\r\n{"))), p.span(cs.not("\n"))),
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
        rule(
          p
            .seq(p.span(cs.of("#"), { min: 1, max: 6 }), p.spaceOrEof(), p.span(cs.not("\n")))
            .emit("section"),
        ),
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

    const mdEmph = (
      ch: "*" | "_" | "~",
      n: 1 | 2 | 3,
      kind: TokenKey,
      opts: { stream?: boolean; prevNotWord?: boolean; nextNotWord?: boolean } = {},
    ): SyntaxRule => {
      const delim = ch.repeat(n);
      const innerParts = [p.span(cs.not(ch + "\n"), { min: 1 })];
      for (let k = n - 1; k >= 1; k--) {
        innerParts.push(p.seq(ch.repeat(k), p.notLook(ch)));
      }
      const body =
        n === 1
          ? p.seq(
              p.notLook(p.char(cs.of(` ${ch}\t\n`))),
              p.span(cs.not(ch + "\n"), { min: 1 }),
              delim,
            )
          : n === 2 && opts.stream
            ? p.seq(
                p.notLook(delim),
                p.char(cs.not("\n")),
                p.repeat(p.choice(...innerParts)),
                delim,
              )
            : p.seq(
                p.notLook(p.char(cs.of(` ${ch}\t\n`))),
                p.repeat(p.choice(...innerParts), 1),
                delim,
              );
      const closed = opts.nextNotWord ? p.seq(body, p.notLook(p.char(cs.identCont))) : body;
      const match = opts.stream
        ? p.seq(
            delim,
            p.choice(closed, p.seq(p.char(cs.not(` \t\n${ch}`)), p.span(cs.not("\n")))),
          )
        : p.seq(delim, closed);
      return rule(match.emit(kind), opts.prevNotWord ? { prevNot: cs.identCont } : undefined);
    };

    inline.onNewline(g.to(lineStart)).rules(
      blockComment("<!--", "-->"),
      lit("\\", "plain", { nextIn: cs.of("\n") }),
      nextRune("\\", "esc"),
      rule(p.inlineDelim({ delim: p.span(cs.of("`"), { min: 1 }), emit: "str" })),
      mdEmph("*", 3, "kwd", { stream: true }),
      mdEmph("*", 2, "kwd", { stream: true }),
      mdEmph("~", 2, "del", { stream: true }),
      mdEmph("_", 3, "kwd", { prevNotWord: true, nextNotWord: true }),
      mdEmph("_", 2, "kwd", { prevNotWord: true, nextNotWord: true }),
      mdEmph("*", 1, "type", { stream: true, prevNotWord: true }),
      mdEmph("_", 1, "type", { prevNotWord: true, nextNotWord: true }),
      rule(
        p.seq(
          p.seq(p.opt("!"), "[", p.span(cs.not("]\n"), { max: 255 }), "]").emit("func"),
          p.choice(
            p.seq(
              p.lit("(").emit("punct"),
              p.choice(
                p.balanced("(", ")", {
                  skip: p.seq("\\", p.char(cs.not("\n"))),
                  stop: cs.of("\n"),
                  body: { emit: "str" },
                  closeKind: "punct",
                }),
                p.span(cs.not(")\n")).emit("str"),
              ),
            ),
            p.seq("[", p.span(cs.not("]\n"), { max: 255 }), "]").emit("type"),
          ),
        ),
      ),
      lit("|", "punct"),
    );
  },
);
