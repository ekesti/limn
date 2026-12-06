import {
  cs,
  defineLang,
  esc,
  identRule,
  lineComment,
  lit,
  nextRune,
  p,
  rule,
  string,
  words,
} from "../dsl/index.ts";

const ADOC_BLOCK_ATTR_WORDS = words({
  kwd: "NOTE TIP IMPORTANT WARNING CAUTION source listing literal pass quote verse example sidebar open abstract appendix bibliography colophon dedication glossary index preface discrete float",
});

export default defineLang(
  {
    name: "asciidoc",
    aliases: ["adoc", "asciidoctor"],
    group: "docs",
    extensions: ["adoc", "asciidoc", "asc"],
  },
  (g) => {
    const lineStart = g.mode("lineStart");
    const inline = g.mode("inline");
    const adocBlockAttr = g.mode("adocBlockAttr");
    const adocVerbatimBody = g.mode("adocVerbatimBody");

    const delimLine = (ch: string, min: number) =>
      p.seq(p.span(cs.of(ch), { min }), p.span(cs.ws), p.atEol());

    const optBlockTitleLine = p.opt(
      p.seq(
        p.lit(".").emit("punct"),
        p.look(p.char(cs.not(cs.allWs, "."))),
        p.span(cs.not("\n")).emit("section"),
        p.newline(),
      ),
    );
    const optAttrTail = p.opt(
      p.seq(p.lit(",").emit("punct"), p.span(cs.not("]\n")).emit("prop")),
    );

    const calloutRule = rule(
      p.seq("<", p.choice(p.span(cs.digit, { min: 1 }), "."), ">").emit("const"),
    );

    adocVerbatimBody.defaultKind("str").rules(calloutRule);

    // `[source,<lang>]` / `[,<lang>]` + `----`..`------` listing block with exact-length closing
    // and dynamic runtime language lookup across all registered languages.
    const adocSourceFenced = rule(
      p.fenced({
        preFence: (lang) =>
          p.seq(
            p.lit("[").emit("punct"),
            p.opt(p.lit("source").emit("kwd")),
            p.lit(",").emit("punct"),
            p.span(cs.ws),
            lang(p.span(cs.identCont.union("-+#"), { min: 1 })).emit("type"),
            optAttrTail,
            p.lit("]").emit("punct"),
            p.span(cs.ws),
            p.newline(),
            optBlockTitleLine,
          ),
        fence: p.seq("----", p.span(cs.of("-"))),
        afterFence: p.span(cs.ws),
        newline: p.newline(),
        maxLead: 0,
        exactClose: true,
        fenceKind: "kwd",
        trailingNewline: true,
      }),
      { atLineStart: true },
    );

    // Exact-length delimited blocks (`////`, `----`, `....`, `++++`) using captured close delimiter.
    const exactDelimBlock = (
      ch: string,
      delimKind: "cmnt" | "kwd",
      bodyKind: "cmnt" | "str",
      withCallouts = false,
    ) =>
      rule(
        p.seq(
          p.heredoc({
            open: "",
            openKind: delimKind,
            space: p.empty(),
            delim: (cap) => cap(p.seq(ch.repeat(4), p.span(cs.of(ch)))),
            delimKind,
            restOfLine: p.span(cs.ws),
            bodyKind,
            bodyMode: withCallouts ? adocVerbatimBody : undefined,
            closeKind: delimKind,
          }),
          p.opt("\n"),
        ),
        { atLineStart: true },
      );

    adocBlockAttr
      .skipSpaces()
      .onNewline(g.pop())
      .rules(
        lit("]", "punct", { trans: g.pop() }),
        string('"', { escape: esc.backslash() }),
        string("'", { escape: esc.backslash() }),
        // `#id` / `.role` shorthands inside `[#custom-id.role]`
        rule(p.seq(p.lit("#").emit("punct"), p.span(cs.hyphenIdent, { min: 1 }).emit("func"))),
        rule(p.seq(p.lit(".").emit("punct"), p.span(cs.hyphenIdent, { min: 1 }).emit("type"))),
        lit("=", "oper"),
        lit(",", "punct"),
        identRule({
          start: cs.identStart,
          cont: cs.hyphenIdent,
          table: ADOC_BLOCK_ATTR_WORDS,
          fallback: "prop",
        })
          .beforeTable("=", "prop", { noSpace: true })
          .toRule(),
      );

    lineStart
      .onNewline(g.to(lineStart))
      .onDefault(g.toReconsume(inline))
      .rules(
        // Delimited block openers (must precede `//`, `=`, `.Title`, and list markers)
        exactDelimBlock("/", "cmnt", "cmnt"),
        exactDelimBlock("-", "kwd", "str", true),
        exactDelimBlock(".", "kwd", "str", true),
        exactDelimBlock("+", "kwd", "str"),
        rule(
          p
            .choice(
              delimLine("=", 4),
              delimLine("*", 4),
              delimLine("_", 4),
              p.seq("--", p.span(cs.ws), p.atEol()),
              p.seq("|", p.span(cs.of("="), { min: 3 }), p.span(cs.ws), p.atEol()),
            )
            .emit("kwd"),
          { atLineStart: true },
        ),
        rule(
          p.choice(p.seq("'''", p.span(cs.ws), p.atEol()), p.seq("<<<", p.span(cs.ws), p.atEol())).emit("cmnt"),
          { atLineStart: true },
        ),
        // Line comment (`// ...`)
        lineComment("//", { atLineStart: true }),
        // Headings (`=` .. `======`)
        rule(
          p
            .seq(p.span(cs.of("="), { min: 1, max: 6 }), p.char(cs.ws), p.span(cs.not("\n")))
            .emit("section"),
          { atLineStart: true },
        ),
        // Document attributes (`:attr: value`, `:!attr:`, `:attr!:`)
        rule(
          p.seq(
            p.lit(":").emit("punct"),
            p.opt(p.lit("!").emit("oper")),
            p.seq(p.char(cs.alnum.union("_")), p.span(cs.hyphenIdent)).emit("prop"),
            p.opt(p.lit("!").emit("oper")),
            p.lit(":").emit("punct"),
            p.opt(p.seq(p.span(cs.ws, { min: 1 }), p.span(cs.not("\n")).emit("str"))),
          ),
          { atLineStart: true },
        ),
        // `[source,<lang>]` / `[,<lang>]` + `----`..`------` embedded listing block
        adocSourceFenced,
        // Paragraph-form `[source,<lang>]` / `[,<lang>]` not followed by `----`
        rule(
          p.seq(
            p.lit("[").emit("punct"),
            p.opt(p.lit("source").emit("kwd")),
            p.lit(",").emit("punct"),
            p.span(cs.ws),
            p.span(cs.not(",]\n"), { min: 1 }).emit("type"),
            optAttrTail,
            p.lit("]").emit("punct"),
          ),
          { atLineStart: true },
        ),
        // Block anchor (`[[id]]`, `[[id, label]]`)
        rule(
          p.seq(
            p.lit("[[").emit("punct"),
            p.span(cs.not("],\n"), { min: 1 }).emit("func"),
            p.opt(p.seq(p.lit(",").emit("punct"), p.span(cs.not("]\n")).emit("str"))),
            p.lit("]]").emit("punct"),
          ),
          { atLineStart: true },
        ),
        // General block attribute list (`[NOTE]`, `[cols="1,2"]`, `[#id.role]`)
        lit("[", "punct", { atLineStart: true, trans: g.push(adocBlockAttr) }),
        // Block title (`.Title`)
        rule(
          p.seq(
            p.lit(".").emit("punct"),
            p.look(p.char(cs.not(cs.allWs, "."))),
            p.span(cs.not("\n")).emit("section"),
          ),
          { atLineStart: true },
        ),
        // Block macros (`include::path[opts]`, `image::path[alt]`, `ifdef::attr[]`, ...)
        rule(
          p.seq(
            p
              .choice("include", "image", "video", "audio", "toc", "ifdef", "ifndef", "ifeval", "endif")
              .emit("kwd"),
            p.lit("::").emit("punct"),
            p.span(cs.not("[\n")).emit("str"),
            p.lit("[").emit("punct"),
            p.span(cs.not("]\n")).emit("prop"),
            p.lit("]").emit("punct"),
          ),
          { atLineStart: true },
        ),
        // Admonition paragraphs (`NOTE:`, `TIP:`, `IMPORTANT:`, `WARNING:`, `CAUTION:`)
        rule(
          p.seq(
            p.choice("NOTE", "TIP", "IMPORTANT", "WARNING", "CAUTION").emit("kwd"),
            p.lit(":").emit("punct"),
            p.look(p.char(cs.ws)),
          ),
          { atLineStart: true, trans: g.to(inline) },
        ),
        // Callout list item (`<1> ...`, `<.> ...`)
        rule(
          p.seq(
            p.seq("<", p.choice(p.span(cs.digit, { min: 1 }), "."), ">").emit("const"),
            p.look(p.char(cs.ws)),
          ),
          { atLineStart: true, trans: g.to(inline) },
        ),
        // Checklist / unordered list (`* [x]`, `**`, `-`) & ordered list (`.`, `..`)
        rule(
          p.seq(
            p.span(cs.ws),
            p.choice(p.span(cs.of("*"), { min: 1, max: 5 }), p.lit("-")).emit("oper"),
            p.span(cs.ws, { min: 1 }),
            p.opt(
              p.seq(
                p.seq("[", p.char(cs.of(" *xX")), "]").emit("const"),
                p.look(p.choice(p.atEol(), p.char(cs.ws))),
              ),
            ),
          ),
          { atLineStart: true, trans: g.to(inline) },
        ),
        rule(
          p.seq(
            p.span(cs.ws),
            p.span(cs.of("."), { min: 1, max: 5 }).emit("oper"),
            p.span(cs.ws, { min: 1 }),
          ),
          { atLineStart: true, trans: g.to(inline) },
        ),
        // Description list term (`Term::`)
        rule(
          p.seq(
            p.span(cs.not(":\n"), { min: 1 }).emit("prop"),
            p.lit("::").emit("punct"),
            p.look(p.choice(p.atEol(), p.char(cs.ws))),
          ),
          { atLineStart: true, trans: g.to(inline) },
        ),
      );

    inline.onNewline(g.to(lineStart)).rules(
      nextRune("\\", "esc"),
      // Inline macros (`xref:target[text]`, `link:url[text]`, `image:path[alt]`, `kbd:[...]`, ...)
      rule(
        p.seq(
          p
            .choice("xref", "link", "image", "kbd", "btn", "menu", "icon", "footnote", "pass", "anchor")
            .emit("func"),
          p.lit(":").emit("punct"),
          p.span(cs.not("[\n")).emit("str"),
          p.lit("[").emit("punct"),
          p.span(cs.not("]\n")).emit("prop"),
          p.lit("]").emit("punct"),
        ),
        { prevNot: cs.identCont },
      ),
      // URLs with optional `[label]`
      rule(
        p.seq(
          p
            .seq(
              p.choice("https://", "http://", "mailto:"),
              p.span(cs.not(cs.allWs, "[]<>\"'()")),
            )
            .emit("str"),
          p.opt(
            p.seq(
              p.lit("[").emit("punct"),
              p.span(cs.not("]\n")).emit("func"),
              p.lit("]").emit("punct"),
            ),
          ),
        ),
      ),
      // Cross-references (`<<target>>`, `<<target,label>>`)
      rule(
        p.seq(
          p.lit("<<").emit("punct"),
          p.span(cs.not(">,\n"), { min: 1 }).emit("func"),
          p.opt(p.seq(p.lit(",").emit("punct"), p.span(cs.not(">\n")).emit("str"))),
          p.lit(">>").emit("punct"),
        ),
      ),
      // Inline anchor (`[[id]]`)
      rule(
        p.seq(
          p.lit("[[").emit("punct"),
          p.span(cs.not("]\n"), { min: 1 }).emit("func"),
          p.lit("]]").emit("punct"),
        ),
      ),
      // Callouts (`<1>`, `<.>`)
      calloutRule,
      // Attribute references (`{attr}`, `{counter:num}`)
      rule(
        p.seq(
          p.lit("{").emit("punct"),
          p.seq(p.char(cs.alnum.union("_")), p.span(cs.hyphenIdent.union(":"))).emit("var"),
          p.lit("}").emit("punct"),
        ),
      ),
      // Inline passthrough (`+++...+++`, `++...++`, `+...+`)
      rule(p.inlineDelim({ delim: p.lit("+++"), emit: "str" })),
      rule(p.inlineDelim({ delim: p.lit("++"), emit: "str" })),
      rule(
        p
          .seq(
            "+",
            p.notLook(p.char(cs.allWs.union("+"))),
            p.span(cs.not("+\n"), { min: 1 }),
            "+",
            p.notLook(p.char(cs.identCont)),
          )
          .emit("str"),
        { prevNot: cs.identCont },
      ),
      // Inline monospace (`` ``...`` ``, `` `...` ``)
      rule(p.inlineDelim({ delim: p.lit("``"), emit: "str" })),
      rule(p.inlineDelim({ delim: p.lit("`"), emit: "str" })),
      // Bold (`**unconstrained**`, `*constrained*`)
      rule(
        p
          .seq(
            "**",
            p.notLook(p.char(cs.allWs.union("*"))),
            p.repeat(p.choice(p.span(cs.not("*\n"), { min: 1 }), p.seq("*", p.notLook("*"))), 1),
            "**",
          )
          .emit("kwd"),
      ),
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
      // Italic (`__unconstrained__`, `_constrained_`)
      rule(
        p
          .seq(
            "__",
            p.notLook(p.char(cs.allWs.union("_"))),
            p.repeat(p.choice(p.span(cs.not("_\n"), { min: 1 }), p.seq("_", p.notLook("_"))), 1),
            "__",
          )
          .emit("type"),
      ),
      rule(
        p
          .seq(
            "_",
            p.notLook(p.char(cs.allWs.union("_"))),
            p.span(cs.not("_\n"), { min: 1 }),
            "_",
            p.notLook(p.char(cs.identCont)),
          )
          .emit("type"),
        { prevNot: cs.identCont },
      ),
      // Table cell separator `|`
      lit("|", "punct"),
    );
  },
);
