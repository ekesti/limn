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
  type TokenKey,
  words,
} from "../dsl/index.ts";

// Standard HTML5 multi-letter tag names and 1-letter tags (lowercase only to avoid matching
// capitalized types/placeholders like `<Option>`, `<Object>`, `<Input>`, `<Header>`, `<Title>`).
const MD_HTML_TAGS = words({
  kwd: "abbr address area article aside audio base bdi bdo blockquote body br button canvas caption center cite code col colgroup data datalist dd del details dfn dialog div dl dt em embed fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hgroup hr html iframe img input ins kbd label legend li link main map mark math menu meter nav noscript object ol optgroup option output param picture pre progress rp rt ruby samp script search section select slot small source span strong style sub summary sup svg table tbody td template textarea tfoot th thead time title tr track ul var video wbr",
});
const MD_HTML_SHORT_TAGS = words({ kwd: "a b i p q s u" });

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

    const HTML_TAG_CONT = cs.identCont.union("-");
    // Single optional newline between attributes (never across blank lines).
    const htmlWs1 = p.choice(
      p.seq(p.span(cs.ws), p.newline(), p.span(cs.ws)),
      p.span(cs.ws, { min: 1 }),
    );
    const htmlWs0 = p.choice(
      p.seq(p.span(cs.ws), p.newline(), p.span(cs.ws)),
      p.span(cs.ws),
    );
    const htmlAttrName = p.seq(p.char(cs.alpha.union("_:")), p.span(cs.identCont.union(".:-")));
    const htmlAttrVal = p.choice(
      p.seq('"', p.span(cs.not('"\n')), '"').emit("str"),
      p.seq("'", p.span(cs.not("'\n")), "'").emit("str"),
      p.span(cs.not(cs.allWs, "\"'=<>`"), { min: 1 }).emit("str"),
    );
    const htmlAttr = p.seq(
      htmlWs1,
      htmlAttrName.emit("prop"),
      p.opt(p.seq(p.span(cs.ws), p.lit("=").emit("oper"), p.span(cs.ws), htmlAttrVal)),
    );
    const htmlBoolAttr = p.seq(
      htmlWs1,
      htmlAttrName.emit("prop"),
      p.notLook(p.seq(p.span(cs.ws), "=")),
    );
    const htmlAssignedAttr = p.seq(
      htmlWs1,
      htmlAttrName.emit("prop"),
      p.span(cs.ws),
      p.lit("=").emit("oper"),
      p.span(cs.ws),
      htmlAttrVal,
    );
    const htmlTagClose = p.seq(htmlWs0, p.choice("/>", ">").emit("punct"));

    // Atomic inline/block HTML tags: only known HTML5 tag names with valid attributes and a closing `>`
    // so generics (`Vec<T>`, `Map<A, B>`), placeholders (`<your-token>`), autolinks (`<https://...>`),
    // and unclosed `<tag` never false-positive or leak into following lines.
    const htmlTagWord = p.seq(p.char(cs.alpha), p.span(HTML_TAG_CONT));
    const mdHtmlCloseTag = rule(
      p.seq(
        p.lit("</").emit("punct"),
        p.choice(
          htmlTagWord.classify(MD_HTML_TAGS, "kwd", { requireHit: true }),
          p.char(cs.lower).classify(MD_HTML_SHORT_TAGS, "kwd", { requireHit: true }),
        ),
        p.span(cs.ws),
        p.lit(">").emit("punct"),
      ),
    );
    const mdHtmlOpenTag = rule(
      p.seq(
        p.lit("<").emit("punct"),
        htmlTagWord.classify(MD_HTML_TAGS, "kwd", { requireHit: true }),
        p.repeat(htmlAttr),
        htmlTagClose,
      ),
    );
    // 1-letter tags (`<a>`, `<b>`, `<i>`, `<p>`, `<q>`, `<s>`, `<u>`) must be lowercase, not glued
    // to a preceding identifier (`foo<a>`), and either bare (`<b>`, `<p>`) or have at least one
    // `=` attribute (`<a download href="...">`) so comparisons like `x <a and b > 0` stay plain.
    const mdHtmlShortOpenTag = rule(
      p.seq(
        p.lit("<").emit("punct"),
        p.char(cs.lower).classify(MD_HTML_SHORT_TAGS, "kwd", { requireHit: true }),
        p.choice(
          htmlTagClose,
          p.seq(p.repeat(htmlBoolAttr), htmlAssignedAttr, p.repeat(htmlAttr), htmlTagClose),
        ),
      ),
      { prevNot: cs.identCont },
    );

    // Block-level `<script>` / `<style>` at line start: embed when followed by a newline
    // (multiline block), closed on the same line, or starting with code (non-space) and closed
    // before a blank line — so `<style>.box {\n...\n</style>` works while unclosed prose
    // `<script> is used to...` never swallows following paragraphs.
    const mdHtmlBlockEmbed = (tag: string, lang: string): SyntaxRule =>
      rule(
        p.seq(
          p.lit("<").emit("punct"),
          p.litFold(tag).emit("kwd"),
          p.notLook(p.char(HTML_TAG_CONT)),
          p.repeat(htmlAttr),
          p.span(cs.ws),
          p.lit(">").emit("punct"),
          p.look(
            p.choice(
              p.seq(p.span(cs.ws), p.atEol()),
              p.seq(
                p.span(cs.not("\n<")),
                p.repeat(p.seq("<", p.notLook(p.litFold(`/${tag}`)), p.span(cs.not("\n<")))),
                p.litFold(`</${tag}`),
              ),
              p.seq(
                p.notLook(p.char(cs.ws)),
                p.repeat(
                  p.choice(
                    p.span(cs.not("\n<"), { min: 1 }),
                    p.seq("<", p.notLook(p.litFold(`/${tag}`))),
                    p.seq("\n", p.notLook(p.seq(p.span(cs.ws), p.atEol()))),
                  ),
                ),
                p.litFold(`</${tag}`),
              ),
            ),
          ),
          p.until(`</${tag}`, {
            fold: true,
            afterIn: cs.allWs.union(">/"),
            body: { embedLookup: lang },
          }),
        ),
        { trans: g.to(inline) },
      );

    const mdFence = (ch: "`" | "~") =>
      p.fenced({
        indent: p.span(cs.of(" "), { max: 3 }),
        fence: p.span(cs.of(ch), { min: 3 }),
        afterFence:
          ch === "`" ? p.notLook(p.seq(p.span(cs.not("\n`")), "`")) : undefined,
        info: (lang) =>
          p.seq(p.span(cs.ws), lang(p.span(cs.not(cs.allWs, ",{"))), p.span(cs.not("\n"))),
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
            p.newline(),
            p.until("\n---", { body: { embedLookup: "yaml" } }),
            "\n",
            p.lit("---").emit("section"),
            p.atEol(),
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
        mdHtmlBlockEmbed("script", "js"),
        mdHtmlBlockEmbed("style", "css"),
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
            p.span(cs.nonSpace, { min: 1 }).emit("str"),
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
              p.notLook(p.char(cs.allWs.union(ch))),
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
                p.notLook(p.char(cs.allWs.union(ch))),
                p.repeat(p.choice(...innerParts), 1),
                delim,
              );
      const closed = opts.nextNotWord ? p.seq(body, p.notLook(p.char(cs.identCont))) : body;
      const match = opts.stream
        ? p.seq(
            delim,
            p.choice(closed, p.seq(p.char(cs.not(cs.allWs, ch)), p.span(cs.not("\n")))),
          )
        : p.seq(delim, closed);
      return rule(match.emit(kind), opts.prevNotWord ? { prevNot: cs.identCont } : undefined);
    };

    inline.onNewline(g.to(lineStart)).rules(
      blockComment("<!--", "-->"),
      mdHtmlCloseTag,
      mdHtmlOpenTag,
      mdHtmlShortOpenTag,
      rule(p.seq("&", p.span(cs.identCont.union("#"), { min: 1, max: 11 }), ";").emit("esc")),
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
