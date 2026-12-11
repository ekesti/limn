import {
  cs,
  defineLang,
  esc,
  lit,
  number,
  p,
  rule,
  skip,
  string,
  type SyntaxRule,
} from "../dsl/index.ts";

const HAML_TAG_START = cs.alpha.union("_");
const HAML_TAG_CONT = cs.identCont.union("-:");
const HAML_ATTR_CONT = cs.identCont.union("-:");

const rbSkip = skip()
  .quote('"')
  .quote("'")
  .lineComment("#");

const hamlInterpRules: readonly SyntaxRule[] = [
  rule(p.seq("\\", "#{").emit("esc")),
  rule(
    p.seq(
      p.lit("#{").emit("kwd"),
      p.balanced("{", "}", {
        skip: rbSkip,
        body: { embedLookup: "rb" },
        closeKind: "kwd",
      }),
    ),
  ),
];

export default defineLang(
  {
    name: "haml",
    group: "web",
    extensions: ["haml"],
  },
  (g) => {
    const root = g.mode("root");
    const tagTail = g.mode("hamlTagTail");
    const htmlAttrs = g.mode("hamlHtmlAttrs");
    const htmlAttrEq = g.mode("hamlHtmlAttrEq");
    const htmlAttrVal = g.mode("hamlHtmlAttrVal");
    const text = g.mode("hamlText");

    const hamlDblStr = g.interpString("hamlDblStr", {
      close: '"',
      multiline: true,
      escape: esc.backslash("hex2", "u4"),
      extraRules: hamlInterpRules,
    });

    const rbLineTail = p.span(cs.not("\n")).embedLookup("rb");

    text.onNewline(g.to(root)).rules(...hamlInterpRules);

    htmlAttrVal
      .skipSpaces()
      .onNewline(g.to(htmlAttrs))
      .onDefault(g.toReconsume(htmlAttrs))
      .rules(
        lit('"', "str", { trans: g.push(hamlDblStr, { returnTo: htmlAttrs }) }),
        string("'", { escape: esc.backslash(), multiline: true, trans: g.to(htmlAttrs) }),
        number({ trans: g.to(htmlAttrs) }),
        rule(
          p
            .seq(
              p.opt(p.choice(p.seq("@", "@"), "@", "$")),
              p.ident(cs.identStart, cs.identCont.union("?!")),
              p.repeat(
                p.choice(
                  p.seq(".", p.ident(cs.identStart, cs.identCont.union("?!"))),
                  p.seq("(", p.balanced("(", ")", { skip: rbSkip, requireClose: true })),
                  p.seq("[", p.balanced("[", "]", { skip: rbSkip, requireClose: true })),
                ),
              ),
            )
            .embedLookup("rb"),
          { trans: g.to(htmlAttrs) },
        ),
      );

    htmlAttrEq
      .skipSpaces()
      .onNewline(g.to(htmlAttrs))
      .onDefault(g.toReconsume(htmlAttrs))
      .rules(lit("=", "oper", { trans: g.to(htmlAttrVal) }));

    htmlAttrs.skipSpaces().rules(
      lit(")", "punct", { trans: g.pop() }),
      rule(p.seq(p.char(cs.identStart), p.span(HAML_ATTR_CONT)).emit("prop"), {
        trans: g.to(htmlAttrEq),
      }),
    );

    tagTail
      .onNewline(g.to(root))
      .rules(
        // Chained `.class` and `#id` selectors
        rule(p.seq(p.char(cs.of(".#")), p.char(HAML_TAG_START.union("-")), p.span(HAML_TAG_CONT)).emit("type")),
        // Ruby hash attributes `{ class: "btn", data: { id: @id } }`
        rule(
          p.seq(
            p.lit("{").emit("punct"),
            p.balanced("{", "}", {
              skip: rbSkip,
              body: { embedLookup: "rb" },
              closeKind: "punct",
            }),
          ),
        ),
        // HTML-style attributes `(class="btn" data-id=@id)`
        lit("(", "punct", { trans: g.push(htmlAttrs) }),
        // Object reference `[object, :prefix]`
        rule(
          p.seq(
            p.lit("[").emit("punct"),
            p.balanced("[", "]", {
              skip: rbSkip,
              body: { embedLookup: "rb" },
              closeKind: "punct",
            }),
          ),
        ),
        // Whitespace removal / self-closing markers (`<`, `>`, `/`)
        lit(["<", ">", "/"], "punct"),
        // Interpolated text `== Hello #{name}`
        lit("==", "punct", { trans: g.to(text) }),
        // Inline Ruby evaluation (`!=`, `&=`, `=`)
        rule(p.seq(p.choice("!=", "&=", "=").emit("punct"), rbLineTail)),
        // Space transitions to inline text
        rule(p.span(cs.ws, { min: 1 }), { trans: g.to(text) }),
      );

    root.skipSpaces().rules(
      // Multi-line indented Haml silent comments (`-#`) and HTML comments (`/`)
      rule(
        p.indentBlock({
          header: () => p.seq(p.choice("-#", "/"), p.span(cs.not("\n")), p.newline()).emit("cmnt"),
          emit: "cmnt",
        }),
        { atLineStart: true },
      ),
      rule(p.seq(p.choice("-#", "/"), p.span(cs.not("\n"))).emit("cmnt"), { atLineStart: true }),
      // Doctype: `!!!`, `!!! 5`, `!!! Strict`
      rule(p.seq("!!!", p.span(cs.not("\n"))).emit("section"), { atLineStart: true }),
      // Filter headers: `:javascript`, `:css`, `:ruby`, `:plain`, `:markdown`
      rule(p.seq(":", p.char(HAML_TAG_START), p.span(HAML_TAG_CONT)).emit("section"), {
        atLineStart: true,
      }),
      // Element tag: `%html`, `%div`, `%h1`
      rule(p.seq("%", p.char(HAML_TAG_START), p.span(HAML_TAG_CONT)).emit("kwd"), {
        atLineStart: true,
        trans: g.to(tagTail),
      }),
      // Implicit `%div` with `.class` or `#id`
      rule(p.seq(p.char(cs.of(".#")), p.char(HAML_TAG_START.union("-")), p.span(HAML_TAG_CONT)).emit("type"), {
        atLineStart: true,
        trans: g.to(tagTail),
      }),
      // Interpolated line `== ...`
      lit("==", "punct", { atLineStart: true, trans: g.to(text) }),
      // Ruby script/output lines: `!= expr`, `&= expr`, `= expr`, `- code`
      rule(p.seq(p.choice("!=", "&=", "=", "-").emit("punct"), rbLineTail), { atLineStart: true }),
      // Escaped literal line `\= text`
      lit("\\", "esc", { atLineStart: true, trans: g.to(text) }),
      // Interpolation inside plain text lines
      ...hamlInterpRules,
    );
  },
);
