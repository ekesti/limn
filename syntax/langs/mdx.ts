import {
  blockComment,
  cs,
  defineLang,
  esc,
  frontmatterRule,
  ident,
  lineComment,
  lineSpan,
  lit,
  nextRune,
  p,
  rule,
  string,
  type SyntaxRule,
  type TokenKey,
} from "../dsl/index.ts";
import { jsExprSkip } from "../dsl/families/js-patterns.ts";
import { JSX_TAG_START } from "../dsl/families/jsx.ts";

const MDX_TAG_LOWER = cs.lower.union("_$", cs.nonAscii);
const MDX_TAG_CONT = cs.identCont.union(".-");
const MDX_ATTR_SET = cs.identCont.union("-:");
const MDX_IDENT_START = cs.identStart.union("$");
const MDX_IDENT_CONT = cs.identCont.union("$");

// Matches a JS regex literal appearing at the start of a `{ /.../ ... }` expression
// so `{` or `}` inside regex character classes (e.g. `{ /[{]/.test(s) }`) do not skew brace depth.
const mdxLeadingRegex = p.seq(
  "/",
  p.notLook(p.char(cs.of("/*\n"))),
  p.repeat(
    p.choice(
      p.span(cs.not("/[\\\n"), { min: 1 }),
      p.seq("\\", p.char(cs.not("\n"))),
      p.seq(
        "[",
        p.repeat(
          p.choice(
            p.span(cs.not("]\\\n"), { min: 1 }),
            p.seq("\\", p.char(cs.not("\n"))),
          ),
        ),
        "]",
      ),
    ),
  ),
  "/",
  p.span(cs.alpha),
);

export default defineLang(
  {
    name: "mdx",
    group: "docs",
    extensions: ["mdx"],
  },
  (g) => {
    const lineStart = g.mode("lineStart");
    const lineAfterIndent = g.mode("lineAfterIndent");
    const inline = g.mode("inline");
    const mdxOpenTag = g.mode("mdxOpenTag");
    const mdxCloseTag = g.mode("mdxCloseTag");
    const mdxCloseEnd = g.mode("mdxCloseEnd");
    const mdxTagAttrs = g.mode("mdxTagAttrs");
    const mdxAttrEq = g.mode("mdxAttrEq");
    const mdxAttrVal = g.mode("mdxAttrVal");

    const mdxBraceEmbed = (tr?: ReturnType<typeof g.to>): SyntaxRule =>
      rule(
        p.seq(
          p.lit("{").emit("punct"),
          p.opt(p.seq(p.span(cs.allWs), mdxLeadingRegex).embedLookup("tsx")),
          p.balanced("{", "}", {
            skip: jsExprSkip,
            body: { embedLookup: "tsx" },
            closeKind: "punct",
          }),
        ),
        tr ? { trans: tr } : undefined,
      );

    const mdFence = (ch: "`" | "~") =>
      p.fenced({
        indent: p.span(cs.of(" "), { max: 8 }),
        fence: p.span(cs.of(ch), { min: 3 }),
        afterFence:
          ch === "`" ? p.notLook(p.seq(p.span(cs.not("\n`")), "`")) : undefined,
        info: (lang) =>
          p.seq(p.span(cs.ws), lang(p.span(cs.not(cs.allWs, ",{"))), p.span(cs.not("\n"))),
        infoKind: "type",
        maxLead: 8,
        fenceKind: "kwd",
        trailingNewline: true,
      });

    // Top-level ESM `import` / `export` statements (single-line or balanced multi-line), embedded as TSX.
    const mdxImportHead = p.seq(
      "import",
      p.choice(
        p.seq(p.span(cs.ws), p.look(p.char(cs.of("{*\"'")))),
        p.seq(
          p.span(cs.ws, { min: 1 }),
          p.opt(p.seq("type", p.notLook(p.char(cs.identCont)), p.span(cs.ws, { min: 1 }))),
          p.choice(
            p.look(p.char(cs.of("{*\"'"))),
            p.seq(
              p.ident(MDX_IDENT_START, MDX_IDENT_CONT),
              p.span(cs.ws),
              p.choice(",", p.seq("from", p.notLook(p.char(cs.identCont)))),
            ),
          ),
        ),
      ),
    );

    const mdxExportHead = p.seq(
      "export",
      p.span(cs.ws, { min: 1 }),
      p.choice(
        p.look(p.char(cs.of("{*"))),
        p.seq(
          p.choice(
            "default",
            "const",
            "let",
            "var",
            "function",
            "async",
            "class",
            "type",
            "interface",
            "enum",
          ),
          p.notLook(p.char(cs.identCont)),
        ),
      ),
    );

    const mdxEsmRest = p.repeat(
      p.choice(
        p.seq("{", p.balanced("{", "}", { skip: jsExprSkip })),
        p.seq("(", p.balanced("(", ")", { skip: jsExprSkip })),
        p.seq("[", p.balanced("[", "]", { skip: jsExprSkip })),
        p.seq(
          '"',
          p.repeat(p.choice(p.span(cs.not('"\\\n'), { min: 1 }), p.seq("\\", p.char(cs.not("\n"))))),
          p.opt('"'),
        ),
        p.seq(
          "'",
          p.repeat(p.choice(p.span(cs.not("'\\\n"), { min: 1 }), p.seq("\\", p.char(cs.not("\n"))))),
          p.opt("'"),
        ),
        p.seq(
          "`",
          p.repeat(p.choice(p.span(cs.not("`\\"), { min: 1 }), p.seq("\\", p.anyUtf8()))),
          p.opt("`"),
        ),
        p.seq("//", p.span(cs.not("\n"))),
        p.seq("/*", p.until("*/", { consumeClose: true })),
        // Indented line continuation after binary/assignment operators (e.g. `export const title =\n  "Example"`)
        p.seq(
          p.choice("=>", "&&", "||", "??", p.char(cs.of("=,?:"))),
          p.span(cs.ws),
          p.newline(),
          p.span(cs.ws, { min: 1 }),
        ),
        p.span(cs.not("\n{}()[]\"'`/=,?:&|"), { min: 1 }),
        p.seq("/", p.notLook(p.char(cs.of("/*")))),
        p.char(cs.of("=,?:&|")),
      ),
    );

    const mdxEsmRule = rule(
      p.seq(p.choice(mdxImportHead, mdxExportHead), mdxEsmRest).embedLookup("tsx"),
      { atLineStart: true },
    );

    lineStart
      .onNewline(g.to(lineStart))
      .onDefault(g.toReconsume(lineAfterIndent))
      .rules(
        frontmatterRule("yaml"),
        rule(mdFence("`"), { atLineStart: true }),
        rule(mdFence("~"), { atLineStart: true }),
        mdxEsmRule,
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
      // Autolink (`<https://...>`) before JSX tags
      rule(
        p.seq(
          p.lit("<").emit("punct"),
          p.seq(p.choice("https://", "http://", "mailto:"), p.span(cs.not(cs.allWs, ">"))).emit("str"),
          p.lit(">").emit("punct"),
        ),
      ),
      lit(["<>", "</>"], "punct"),
      lit("</", "punct", { nextIn: JSX_TAG_START, trans: g.push(mdxCloseTag) }),
      lit("<", "punct", {
        prevNot: cs.identCont,
        nextIn: JSX_TAG_START,
        trans: g.push(mdxOpenTag),
      }),
      // Also allow JSX tags immediately after word chars (`Hello<Badge />`, `word<span>`),
      // while keeping generics like `Vec<T>` and `Map<K, V>` plain.
      rule(
        p.seq(
          p.lit("<").emit("punct"),
          p.look(
            p.choice(
              p.seq(p.char(cs.lower), p.span(MDX_TAG_CONT), p.char(cs.allWs.union("/>"))),
              p.seq(
                p.char(cs.upper),
                p.span(MDX_TAG_CONT),
                p.choice(
                  p.seq(p.span(cs.ws), "/>"),
                  p.seq(p.span(cs.ws, { min: 1 }), p.char(cs.identStart.union("{"))),
                ),
              ),
            ),
          ),
        ),
        { trans: g.push(mdxOpenTag) },
      ),
      mdxBraceEmbed(),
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

    mdxOpenTag.onDefault(g.popReconsume()).rules(
      ident({
        start: cs.upper,
        cont: MDX_TAG_CONT,
        fallback: "type",
        trans: g.to(mdxTagAttrs),
      }),
      ident({
        start: MDX_TAG_LOWER,
        cont: MDX_TAG_CONT,
        fallback: "kwd",
        trans: g.to(mdxTagAttrs),
      }),
    );

    mdxCloseTag.onDefault(g.popReconsume()).rules(
      ident({
        start: cs.upper,
        cont: MDX_TAG_CONT,
        fallback: "type",
        trans: g.to(mdxCloseEnd),
      }),
      ident({
        start: MDX_TAG_LOWER,
        cont: MDX_TAG_CONT,
        fallback: "kwd",
        trans: g.to(mdxCloseEnd),
      }),
    );

    mdxCloseEnd
      .skipSpaces()
      .onDefault(g.popReconsume())
      .rules(lit(">", "punct", { trans: g.pop() }));

    mdxTagAttrs.skipSpaces().rules(
      lineComment("//"),
      blockComment("/*", "*/"),
      lit(["/>", ">"], "punct", { trans: g.pop() }),
      mdxBraceEmbed(),
      ident({
        start: MDX_ATTR_SET,
        cont: MDX_ATTR_SET,
        fallback: "prop",
        trans: g.to(mdxAttrEq),
      }),
    );

    mdxAttrEq
      .skipSpaces()
      .onDefault(g.toReconsume(mdxTagAttrs))
      .rules(lit("=", "oper", { trans: g.to(mdxAttrVal) }));

    mdxAttrVal
      .skipSpaces()
      .onDefault(g.toReconsume(mdxTagAttrs))
      .rules(
        string('"', { escape: esc.none, multiline: true, trans: g.to(mdxTagAttrs) }),
        string("'", { escape: esc.none, multiline: true, trans: g.to(mdxTagAttrs) }),
        mdxBraceEmbed(g.to(mdxTagAttrs)),
      );
  },
);
