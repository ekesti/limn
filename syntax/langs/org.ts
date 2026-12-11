import { cs, defineLang, lit, p, rule, words } from "../dsl/index.ts";

const ORG_LANG_CONT = cs.identCont.union("-+#");

const ORG_TODO_WORDS = words({
  kwd: "TODO DONE NEXT WAITING CANCELLED STARTED HOLD",
});

const ORG_PLANNING_WORDS = words({
  kwd: "SCHEDULED DEADLINE CLOSED",
});

// Common Org-babel source block languages (longest alias first per entry).
const ORG_SRC_LANGS: readonly (readonly [string, readonly string[]])[] = [
  ["py", ["python", "py"]],
  ["rs", ["rust", "rs"]],
  ["go", ["go"]],
  ["js", ["javascript", "js"]],
  ["ts", ["typescript", "ts"]],
  ["bash", ["shell", "bash", "sh"]],
  ["sql", ["sql"]],
  ["json", ["json"]],
  ["yaml", ["yaml", "yml"]],
  ["toml", ["toml"]],
  ["c", ["c"]],
  ["cpp", ["cpp", "c++"]],
  ["lisp", ["emacs-lisp", "elisp", "lisp"]],
  ["html", ["html"]],
  ["css", ["css"]],
  ["nix", ["nix"]],
  ["rb", ["ruby", "rb"]],
  ["java", ["java"]],
  ["tex", ["latex", "tex"]],
  ["md", ["markdown", "md"]],
];

const orgDateCore = p.seq(
  p.span(cs.digit, { min: 4, max: 4 }),
  "-",
  p.span(cs.digit, { min: 2, max: 2 }),
  "-",
  p.span(cs.digit, { min: 2, max: 2 }),
);

export default defineLang(
  {
    name: "org",
    group: "docs",
    extensions: ["org"],
  },
  (g) => {
    const lineStart = g.mode("lineStart");
    const inline = g.mode("inline");
    const orgSrcHead = g.mode("orgSrcHead");

    orgSrcHead
      .skipSpaces()
      .onDefault(g.popReconsume())
      .rules(
        ...ORG_SRC_LANGS.map(([target, aliases]) =>
          rule(
            p.seq(
              p.choice(...aliases.map((a) => p.litFold(a))).emit("type"),
              p.notLook(p.char(ORG_LANG_CONT)),
              p.opt(p.seq(p.span(cs.ws, { min: 1 }), p.span(cs.not("\n")).emit("prop"))),
              p.newline(),
              p.until("#+end_src", {
                fold: true,
                afterIn: cs.allWs,
                consumeClose: false,
                body: { embedLookup: target },
              }),
            ),
            { trans: g.pop() },
          ),
        ),
        rule(
          p.seq(
            p.opt(
              p.seq(
                p.span(cs.not(cs.allWs), { min: 1 }).emit("type"),
                p.opt(p.seq(p.span(cs.ws, { min: 1 }), p.span(cs.not("\n")).emit("prop"))),
              ),
            ),
            p.newline(),
            p.until("#+end_src", {
              fold: true,
              afterIn: cs.allWs,
              consumeClose: false,
            }),
          ),
          { trans: g.pop() },
        ),
      );

    const orgSrcOpen = rule(
      p.seq(
        p.span(cs.ws),
        p.litFold("#+begin_src").emit("kwd"),
        p.notLook(p.char(cs.identCont.union("-_"))),
      ),
      { atLineStart: true, trans: g.push(orgSrcHead) },
    );

    const orgExampleBlock = rule(
      p.seq(
        p.span(cs.ws),
        p.litFold("#+begin_example").emit("kwd"),
        p.span(cs.not("\n")),
        p.newline(),
        p.until("#+end_example", {
          fold: true,
          afterIn: cs.allWs,
          consumeClose: false,
          body: { emit: "str" },
        }),
      ),
      { atLineStart: true },
    );

    lineStart
      .onNewline(g.to(lineStart))
      .onDefault(g.toReconsume(inline))
      .rules(
        // Headings (*, **, ***) with optional TODO/DONE keyword and [#A] priority
        rule(
          p.seq(
            p.seq(p.span(cs.of("*"), { min: 1 }), p.span(cs.ws, { min: 1 })).emit("section"),
            p.opt(
              p.seq(
                p.span(cs.upper, { min: 2 }).classify(ORG_TODO_WORDS, "plain", { requireHit: true }),
                p.span(cs.ws, { min: 1 }),
              ),
            ),
            p.opt(
              p.seq(
                p.seq("[#", p.char(cs.upper), "]").emit("const"),
                p.span(cs.ws, { min: 1 }),
              ),
            ),
            p.span(cs.not("\n")).emit("section"),
          ),
          { atLineStart: true },
        ),
        // Fenced #+BEGIN_SRC lang ... #+END_SRC blocks (recognized languages, then plain fallback)
        orgSrcOpen,
        // Closing #+END_SRC (no atLineStart so indented closers left by p.until also match)
        rule(
          p.seq(
            p.span(cs.ws),
            p.litFold("#+end_src").emit("kwd"),
            p.span(cs.not("\n")),
          ),
        ),
        // #+BEGIN_EXAMPLE ... #+END_EXAMPLE
        orgExampleBlock,
        rule(
          p.seq(
            p.span(cs.ws),
            p.litFold("#+end_example").emit("kwd"),
            p.span(cs.not("\n")),
          ),
        ),
        // Other #+BEGIN_* / #+END_* blocks (QUOTE, VERSE, CENTER, EXPORT, ...)
        rule(
          p.seq(
            p.span(cs.ws),
            p
              .seq(
                "#+",
                p.choice(p.litFold("begin_"), p.litFold("end_")),
                p.span(cs.identCont.union("-_"), { min: 1 }),
              )
              .emit("kwd"),
            p.opt(p.seq(p.span(cs.ws, { min: 1 }), p.span(cs.not("\n")).emit("type"))),
          ),
          { atLineStart: true },
        ),
        // Directives (#+TITLE:, #+AUTHOR:, #+DATE:, #+OPTIONS:, #+PROPERTY:, #+RESULTS:, ...)
        rule(
          p.seq(
            p.span(cs.ws),
            p.seq("#+", p.char(cs.alpha), p.span(cs.identCont.union("-_")), ":").emit("kwd"),
            p.opt(p.seq(p.span(cs.ws, { min: 1 }), p.span(cs.not("\n")).emit("str"))),
          ),
          { atLineStart: true },
        ),
        // Line comments (`# ...` or bare `#`)
        rule(
          p.seq(
            p.span(cs.ws),
            p.seq("#", p.choice(p.char(cs.ws), p.atEol()), p.span(cs.not("\n"))).emit("cmnt"),
          ),
          { atLineStart: true },
        ),
        // Drawer delimiters (:PROPERTIES:, :LOGBOOK:, :END:)
        rule(
          p.seq(
            p.span(cs.ws),
            p.seq(":", p.char(cs.alpha), p.span(cs.identCont.union("-_")), ":").emit("prop"),
            p.span(cs.ws),
            p.atEol(),
          ),
          { atLineStart: true },
        ),
        // Drawer property entries (:ID: ..., :CUSTOM_ID: ..., :EFFORT: ...)
        rule(
          p.seq(
            p.span(cs.ws),
            p.seq(":", p.char(cs.alpha), p.span(cs.identCont.union("-_+")), ":").emit("prop"),
            p.span(cs.ws, { min: 1 }),
            p.span(cs.not("\n")).emit("str"),
          ),
          { atLineStart: true },
        ),
        // Planning keywords (SCHEDULED:, DEADLINE:, CLOSED:)
        rule(
          p.seq(
            p.span(cs.ws),
            p.classifySpan(
              (key) => p.seq(key(p.span(cs.upper, { min: 1 })), ":"),
              ORG_PLANNING_WORDS,
              "plain",
              { requireHit: true },
            ),
          ),
          { atLineStart: true, trans: g.to(inline) },
        ),
        // Horizontal rule (-----)
        rule(
          p.seq(p.span(cs.ws), p.span(cs.of("-"), { min: 5 }), p.span(cs.ws), p.atEol()).emit("cmnt"),
          { atLineStart: true },
        ),
        // Table rows (| ... |)
        rule(
          p.seq(p.span(cs.ws), p.lit("|").emit("punct")),
          { atLineStart: true, trans: g.to(inline) },
        ),
        // Unordered list items with optional checkbox ([ ], [X], [-])
        rule(
          p.seq(
            p.span(cs.ws),
            p.char(cs.of("-+")).emit("oper"),
            p.span(cs.ws, { min: 1 }),
            p.opt(
              p.seq(
                p.seq("[", p.char(cs.of(" xX-")), "]").emit("const"),
                p.look(p.choice(p.atEol(), p.char(cs.ws))),
              ),
            ),
          ),
          { atLineStart: true, trans: g.to(inline) },
        ),
        // Ordered list items (1. / 1))
        rule(
          p.seq(
            p.span(cs.ws),
            p.seq(p.span(cs.digit, { min: 1 }), p.char(cs.of(".)"))).emit("oper"),
            p.span(cs.ws, { min: 1 }),
          ),
          { atLineStart: true, trans: g.to(inline) },
        ),
      );

    inline.onNewline(g.to(lineStart)).rules(
      // Links ([[link][desc]] or [[link]])
      rule(
        p.seq(
          p.lit("[[").emit("punct"),
          p.span(cs.not("]\n"), { min: 1 }).emit("str"),
          p.opt(
            p.seq(
              p.lit("][").emit("punct"),
              p.span(cs.not("]\n"), { min: 1 }).emit("func"),
            ),
          ),
          p.lit("]]").emit("punct"),
        ),
      ),
      // Active timestamps (<2026-12-12 Sat>, <2026-12-12 Sat 10:00 +1w>)
      rule(p.seq("<", orgDateCore, p.span(cs.not(">\n"), { max: 40 }), ">").emit("num")),
      // Inactive timestamps ([2026-12-12], [2026-12-12 Sat 09:30])
      rule(p.seq("[", orgDateCore, p.span(cs.not("]\n"), { max: 40 }), "]").emit("num")),
      // Inline code (~code~) and verbatim (=verbatim=)
      rule(
        p
          .seq(
            "~",
            p.notLook(p.char(cs.allWs.union("~"))),
            p.span(cs.not("~\n"), { min: 1 }),
            "~",
            p.notLook(p.char(cs.identCont)),
          )
          .emit("str"),
        { prevNot: cs.identCont },
      ),
      rule(
        p
          .seq(
            "=",
            p.notLook(p.char(cs.allWs.union("="))),
            p.span(cs.not("=\n"), { min: 1 }),
            "=",
            p.notLook(p.char(cs.identCont)),
          )
          .emit("str"),
        { prevNot: cs.identCont },
      ),
      // Bold (*bold*) and italic (/italic/)
      rule(
        p
          .seq(
            "*",
            p.notLook(p.char(cs.allWs.union("*"))),
            p.span(cs.not("*\n"), { min: 1 }),
            "*",
            p.notLook(p.char(cs.identCont)),
          )
          .emit("kwd"),
        { prevNot: cs.identCont },
      ),
      rule(
        p
          .seq(
            "/",
            p.notLook(p.char(cs.allWs.union("/"))),
            p.span(cs.not("/\n"), { min: 1 }),
            "/",
            p.notLook(p.char(cs.identCont)),
          )
          .emit("type"),
        { prevNot: cs.identCont.union(":/") },
      ),
      // Table bars
      lit("|", "punct"),
    );
  },
);
