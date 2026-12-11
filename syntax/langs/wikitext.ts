import { blockComment, cs, defineLang, lit, p, rule, type SyntaxRule } from "../dsl/index.ts";

const TAG_NAME = p.seq(p.char(cs.alpha), p.span(cs.identCont.union("-")));

const TAG_ATTR = p.seq(
  p.span(cs.ws, { min: 1 }),
  p.seq(p.char(cs.alpha), p.span(cs.identCont.union("-:"))).emit("prop"),
  p.opt(
    p.seq(
      p.span(cs.ws),
      p.lit("=").emit("oper"),
      p.span(cs.ws),
      p.choice(
        p.seq('"', p.span(cs.not('"\n')), '"').emit("str"),
        p.seq("'", p.span(cs.not("'\n")), "'").emit("str"),
        p.span(cs.not(cs.allWs, "\"'=<>`"), { min: 1 }).emit("str"),
      ),
    ),
  ),
);

export default defineLang(
  {
    name: "wikitext",
    aliases: ["mediawiki", "wiki"],
    group: "docs",
    extensions: ["wiki", "mediawiki"],
  },
  (g) => {
    const lineStart = g.mode("lineStart");
    const inline = g.mode("inline");
    const templateHead = g.mode("templateHead");
    const templateBody = g.mode("templateBody");
    const tplArgName = g.mode("tplArgName");

    const nowikiRule: SyntaxRule = rule(
      p.seq(
        p.lit("<").emit("punct"),
        p.litFold("nowiki").emit("kwd"),
        p.lit(">").emit("punct"),
        p.until("</nowiki>", { fold: true, consumeClose: false, body: { emit: "str" } }),
        p.lit("</").emit("punct"),
        p.litFold("nowiki").emit("kwd"),
        p.lit(">").emit("punct"),
      ),
    );

    const htmlCloseTag: SyntaxRule = rule(
      p.seq(
        p.lit("</").emit("punct"),
        TAG_NAME.emit("kwd"),
        p.span(cs.ws),
        p.lit(">").emit("punct"),
      ),
    );

    const htmlOpenTag: SyntaxRule = rule(
      p.seq(
        p.lit("<").emit("punct"),
        TAG_NAME.emit("kwd"),
        p.repeat(TAG_ATTR),
        p.span(cs.ws),
        p.choice("/>", ">").emit("punct"),
      ),
    );

    const templateParamRule: SyntaxRule = rule(
      p.seq(
        p.lit("{{{").emit("punct"),
        p.span(cs.not("}|\n"), { min: 1 }).emit("var"),
        p.opt(p.seq(p.lit("|").emit("punct"), p.span(cs.not("}\n")).emit("str"))),
        p.lit("}}}").emit("punct"),
      ),
    );

    const internalLinkRule: SyntaxRule = rule(
      p.seq(
        p.lit("[[").emit("punct"),
        p.span(cs.not("]|\n"), { min: 1 }).emit("str"),
        p.opt(
          p.seq(
            p.lit("|").emit("punct"),
            p.span(cs.not("]\n")).emit("func"),
          ),
        ),
        p.lit("]]").emit("punct"),
      ),
    );

    const externalLinkRule: SyntaxRule = rule(
      p.seq(
        p.lit("[").emit("punct"),
        p
          .seq(
            p.choice("https://", "http://", "//"),
            p.span(cs.not(cs.allWs, "]"), { min: 1 }),
          )
          .emit("str"),
        p.opt(
          p.seq(
            p.span(cs.ws, { min: 1 }),
            p.span(cs.not("]\n"), { min: 1 }).emit("func"),
          ),
        ),
        p.lit("]").emit("punct"),
      ),
    );

    const boldItalicRule: SyntaxRule = rule(
      p
        .seq(
          "'''''",
          p.notLook("'"),
          p.repeat(
            p.choice(
              p.span(cs.not("'\n"), { min: 1 }),
              p.seq("''''", p.notLook("'")),
              p.seq("'''", p.notLook("'")),
              p.seq("''", p.notLook("'")),
              p.seq("'", p.notLook("'")),
            ),
            1,
          ),
          "'''''",
        )
        .emit("kwd"),
    );

    const boldRule: SyntaxRule = rule(
      p
        .seq(
          "'''",
          p.notLook("'"),
          p.repeat(
            p.choice(
              p.span(cs.not("'\n"), { min: 1 }),
              p.seq("''", p.notLook("'")),
              p.seq("'", p.notLook("'")),
            ),
            1,
          ),
          "'''",
        )
        .emit("kwd"),
    );

    const italicRule: SyntaxRule = rule(
      p
        .seq(
          "''",
          p.notLook("'"),
          p.repeat(
            p.choice(p.span(cs.not("'\n"), { min: 1 }), p.seq("'", p.notLook("'"))),
            1,
          ),
          "''",
        )
        .emit("type"),
    );

    const magicWordRule: SyntaxRule = rule(
      p.seq("__", p.span(cs.upper, { min: 2 }), "__").emit("kwd"),
    );

    const entityRule: SyntaxRule = rule(
      p.seq("&", p.span(cs.identCont.union("#"), { min: 1, max: 11 }), ";").emit("esc"),
    );

    const sharedInline: readonly SyntaxRule[] = [
      blockComment("<!--", "-->"),
      nowikiRule,
      htmlCloseTag,
      htmlOpenTag,
      templateParamRule,
      lit("{{", "punct", { trans: g.push(templateHead) }),
      internalLinkRule,
      externalLinkRule,
      boldItalicRule,
      boldRule,
      italicRule,
      magicWordRule,
      entityRule,
    ];

    lineStart
      .onNewline(g.to(lineStart))
      .onDefault(g.toReconsume(inline))
      .rules(
        blockComment("<!--", "-->"),
        // Headings (== Heading == .. ====== Heading ======)
        rule(
          p
            .seq(p.span(cs.of("="), { min: 1, max: 6 }), p.span(cs.not("\n"), { min: 1 }))
            .emit("section"),
          { atLineStart: true },
        ),
        // Horizontal rule (----)
        rule(
          p.seq(p.span(cs.of("-"), { min: 4 }), p.span(cs.ws), p.atEol()).emit("cmnt"),
          { atLineStart: true },
        ),
        // Table delimiters ({|, |-, |}, |+, ||, !!, |, !)
        lit(["{|", "|-", "|}", "|+", "||", "!!", "|", "!"], "punct", {
          atLineStart: true,
          trans: g.to(inline),
        }),
        // List and indentation markers (*, #, :, ;)
        rule(p.span(cs.of("*#:;"), { min: 1 }).emit("oper"), {
          atLineStart: true,
          trans: g.to(inline),
        }),
      );

    inline.onNewline(g.to(lineStart)).rules(
      ...sharedInline,
      lit(["{|", "|-", "|}", "|+", "||", "!!"], "punct"),
    );

    templateHead
      .skipSpaces()
      .onDefault(g.toReconsume(templateBody))
      .rules(
        blockComment("<!--", "-->"),
        lit("}}", "punct", { trans: g.pop() }),
        lit("|", "punct", { trans: g.to(templateBody) }),
        // Parser functions (#if:, #switch:, #expr:, ...)
        rule(
          p.seq(
            p.seq("#", p.span(cs.identCont, { min: 1 })).emit("kwd"),
            p.lit(":").emit("punct"),
          ),
          { trans: g.to(templateBody) },
        ),
        // Template name
        rule(p.span(cs.not("|}\n:<"), { min: 1 }).emit("func", { trimRight: true }), {
          trans: g.to(templateBody),
        }),
      );

    templateBody.rules(
      blockComment("<!--", "-->"),
      templateParamRule,
      lit("}}", "punct", { trans: g.pop() }),
      lit("{{", "punct", { trans: g.push(templateHead) }),
      lit("|", "punct", { trans: g.push(tplArgName) }),
      nowikiRule,
      htmlCloseTag,
      htmlOpenTag,
      internalLinkRule,
      externalLinkRule,
      boldItalicRule,
      boldRule,
      italicRule,
      magicWordRule,
      entityRule,
    );

    tplArgName
      .skipSpaces()
      .onNewline(g.pop())
      .onDefault(g.popReconsume())
      .rules(
        rule(
          p.seq(
            p
              .seq(p.char(cs.not(cs.allWs, "=|{}\n[]<>")), p.span(cs.not("=|{}\n[]<>")))
              .emit("prop", { trimRight: true }),
            p.lit("=").emit("oper"),
          ),
          { trans: g.pop() },
        ),
      );
  },
);
