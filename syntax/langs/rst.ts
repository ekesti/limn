import {
  cs,
  defineLang,
  lit,
  nextRune,
  p,
  rule,
  type SyntaxRule,
} from "../dsl/index.ts";

export default defineLang(
  {
    name: "rst",
    aliases: ["restructuredtext"],
    group: "docs",
    extensions: ["rst", "rest"],
  },
  (g) => {
    const lineStart = g.mode("lineStart");
    const inline = g.mode("inline");

    const sectionAdorn = rule(
      p
        .choice(
          ...["=", "-", "~", "^", "+", "#", '"', "'", "`", "*", "."].map((ch) =>
            p.seq(p.span(cs.of(ch), { min: 3 }), p.span(cs.ws), p.atEol()),
          ),
        )
        .emit("section"),
      { atLineStart: true },
    );

    const rstCodeDirective = rule(
      p.indentBlock({
        header: () =>
          p.seq(
            p.span(cs.ws),
            p.lit(".. ").emit("punct"),
            p.choice("code-block", "sourcecode", "code").emit("kwd"),
            p.lit("::").emit("punct"),
            p.opt(p.seq(p.span(cs.ws, { min: 1 }), p.span(cs.not("\n")).emit("type"))),
            p.newline(),
          ),
        emit: "str",
      }),
      { atLineStart: true },
    );

    const rstDirective = rule(
      p.seq(
        p.span(cs.ws),
        p.lit(".. ").emit("punct"),
        p.seq(p.char(cs.identStart), p.span(cs.identCont.union("-"))).emit("kwd"),
        p.lit("::").emit("punct"),
        p.opt(p.seq(p.span(cs.ws, { min: 1 }), p.span(cs.not("\n")).emit("type"))),
      ),
      { atLineStart: true, trans: g.to(inline) },
    );

    const rstField: SyntaxRule = rule(
      p.seq(
        p.span(cs.ws),
        p.seq(":", p.span(cs.not(":\n"), { min: 1 }), ":").emit("prop"),
        p.notLook("`"),
      ),
      { atLineStart: true, trans: g.to(inline) },
    );

    const rstComment = rule(
      p.indentBlock({
        header: () => p.seq(p.span(cs.ws), ".. ", p.span(cs.not("\n")), p.newline()).emit("cmnt"),
        emit: "cmnt",
      }),
      { atLineStart: true },
    );

    const rstCommentEof = rule(
      p.seq(p.span(cs.ws), ".. ", p.span(cs.not("\n"))).emit("cmnt"),
      { atLineStart: true },
    );

    lineStart
      .onNewline(g.to(lineStart))
      .onDefault(g.toReconsume(inline))
      .rules(
        rstCodeDirective,
        rstDirective,
        sectionAdorn,
        rstField,
        rstComment,
        rstCommentEof,
        lit(["-", "*", "+"], "oper", { nextIn: cs.of(" "), trans: g.to(inline) }),
      );

    inline.onNewline(g.to(lineStart)).rules(
      nextRune("\\", "esc"),
      // Inline literal (``code``)
      rule(p.inlineDelim({ delim: p.lit("``"), emit: "str" })),
      // Interpreted text role (:func:`foo`, :py:class:`Bar`)
      rule(
        p.seq(
          p
            .seq(
              ":",
              p.char(cs.identStart),
              p.span(cs.identCont.union("-")),
              p.opt(p.seq(":", p.char(cs.identStart), p.span(cs.identCont.union("-")))),
              ":",
            )
            .emit("func"),
          p.seq("`", p.span(cs.not("`\n"), { min: 1 }), "`").emit("str"),
        ),
      ),
      // Strong (**bold**) — require non-word boundary so `O(N**2) and O(N**3)` stays literal
      rule(
        p
          .seq(
            "**",
            p.notLook(p.char(cs.allWs.union("*"))),
            p.repeat(p.choice(p.seq("\\", p.anyUtf8()), p.seq(p.notLook("**"), p.char(cs.not("\n"))))),
            "**",
            p.notLook(p.char(cs.identCont)),
          )
          .emit("kwd"),
        { prevNot: cs.identCont },
      ),
      // Emphasis (*italic*)
      rule(
        p
          .seq(
            "*",
            p.notLook(p.char(cs.allWs.union("*"))),
            p.repeat(p.choice(p.seq("\\", p.anyUtf8()), p.char(cs.not("*\n")))),
            "*",
          )
          .emit("type"),
        { prevNot: cs.identCont },
      ),
      // External hyperlink (`label <https://...>`_) or reference (`ref`_)
      rule(
        p
          .seq(
            "`",
            p.span(cs.not("`\n"), { min: 1 }),
            "`",
            p.opt("_"),
          )
          .emit("func"),
      ),
      // Substitution reference (|version|)
      rule(p.seq("|", p.span(cs.not("|\n"), { min: 1 }), "|").emit("var")),
    );
  },
);
