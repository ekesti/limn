import {
  cs,
  defineLang,
  esc,
  lit,
  number,
  p,
  rule,
  skip,
  type SyntaxRule,
  words,
} from "../dsl/index.ts";

const PUG_TAG_START = cs.alpha.union("_");
const PUG_TAG_CONT = cs.identCont.union("-:");
const PUG_ATTR_START = cs.identStart.union("@:#v(");
const PUG_ATTR_CONT = cs.identCont.union("-:.@()[]");

const PUG_JS_EXPR_KWDS = words({
  kwd: "if unless case when while each for",
});

const PUG_PLAIN_KWDS = words({
  kwd: "else default",
});

const PUG_BLOCK_KWDS = words({
  kwd: "block append prepend",
});

const PUG_PATH_KWDS = words({
  kwd: "extends include",
});

const jsSkip = skip()
  .quote('"')
  .quote("'")
  .quote("`", { multiline: true })
  .lineComment("//")
  .blockComment("/*", "*/");

const PUG_DOCTYPE_WORD = words({ kwd: "doctype" });
const PUG_ELSE_WORD = words({ kwd: "else" });
const PUG_BLOCK_WORD = words({ kwd: "block" });
const PUG_MIXIN_WORD = words({ kwd: "mixin" });
const PUG_ATTRS_WORD = words({ kwd: "attributes" });

const pugInterpRules: readonly SyntaxRule[] = [
  rule(p.seq("\\", p.char(cs.of("#!")), "{").emit("esc")),
  rule(
    p.seq(
      p.seq(p.char(cs.of("#!")), "{").emit("kwd"),
      p.balanced("{", "}", {
        skip: jsSkip,
        body: { embedLookup: "js" },
        closeKind: "kwd",
      }),
    ),
  ),
];

export default defineLang(
  {
    name: "pug",
    aliases: ["jade"],
    group: "web",
    extensions: ["pug", "jade"],
  },
  (g) => {
    const root = g.mode("root");
    const tagTail = g.mode("pugTagTail");
    const attrs = g.mode("pugAttrs");
    const attrEq = g.mode("pugAttrEq");
    const attrVal = g.mode("pugAttrVal");
    const text = g.mode("pugText");

    const pugDblStr = g.interpString("pugDblStr", {
      close: '"',
      multiline: true,
      escape: esc.backslash("hex2", "u4"),
      extraRules: pugInterpRules,
    });
    const pugSglStr = g.interpString("pugSglStr", {
      close: "'",
      multiline: true,
      escape: esc.backslash("hex2", "u4"),
      extraRules: pugInterpRules,
    });

    text.onNewline(g.to(root)).rules(
      ...pugInterpRules,
      rule(
        p.seq(
          p.lit("#[").emit("punct"),
          p.balanced("[", "]", {
            skip: jsSkip,
            body: { embedMode: root },
            closeKind: "punct",
          }),
        ),
      ),
    );

    const jsLineTail = p.span(cs.not("\n")).embedLookup("js");

    attrVal
      .skipSpaces()
      .onNewline(g.to(attrs))
      .onDefault(g.toReconsume(attrs))
      .rules(
        lit('"', "str", { trans: g.push(pugDblStr, { returnTo: attrs }) }),
        lit("'", "str", { trans: g.push(pugSglStr, { returnTo: attrs }) }),
        rule(
          p
            .seq(
              "`",
              p.repeat(p.choice(p.span(cs.not("`\\"), { min: 1 }), p.seq("\\", p.anyUtf8()))),
              p.opt("`"),
            )
            .embedLookup("js"),
          { trans: g.to(attrs) },
        ),
        rule(
          p.seq(
            p.lit("(").emit("punct"),
            p.balanced("(", ")", { skip: jsSkip, body: { embedLookup: "js" }, closeKind: "punct" }),
          ),
          { trans: g.to(attrs) },
        ),
        rule(
          p.seq(
            p.lit("[").emit("punct"),
            p.balanced("[", "]", { skip: jsSkip, body: { embedLookup: "js" }, closeKind: "punct" }),
          ),
          { trans: g.to(attrs) },
        ),
        rule(
          p.seq(
            p.lit("{").emit("punct"),
            p.balanced("{", "}", { skip: jsSkip, body: { embedLookup: "js" }, closeKind: "punct" }),
          ),
          { trans: g.to(attrs) },
        ),
        number({ trans: g.to(attrs) }),
        rule(
          p
            .seq(
              p.ident(cs.identStart.union("$"), cs.identCont.union("$")),
              p.repeat(
                p.choice(
                  p.seq(".", p.ident(cs.identStart.union("$"), cs.identCont.union("$"))),
                  p.seq("(", p.balanced("(", ")", { skip: jsSkip, requireClose: true })),
                  p.seq("[", p.balanced("[", "]", { skip: jsSkip, requireClose: true })),
                ),
              ),
            )
            .embedLookup("js"),
          { trans: g.to(attrs) },
        ),
      );

    attrEq
      .skipSpaces()
      .onNewline(g.to(attrs))
      .onDefault(g.toReconsume(attrs))
      .rules(lit(["!=", "="], "oper", { trans: g.to(attrVal) }));

    attrs.skipSpaces().rules(
      lit(")", "punct", { trans: g.pop() }),
      lit(",", "punct"),
      rule(p.seq(p.choice("//-", "//"), p.span(cs.not("\n"))).emit("cmnt")),
      rule(
        p.seq(
          p.choice(
            p.seq(p.char(PUG_ATTR_START), p.span(PUG_ATTR_CONT)),
            p.seq('"', p.span(cs.not('"\n')), '"'),
            p.seq("'", p.span(cs.not("'\n")), "'"),
          ).emit("prop"),
        ),
        { trans: g.to(attrEq) },
      ),
    );

    tagTail
      .onNewline(g.to(root))
      .rules(
        // Class and ID selectors chained onto a tag: `div#app.card.active`
        rule(p.seq(p.char(cs.of(".#")), p.char(PUG_TAG_START.union("-")), p.span(PUG_TAG_CONT)).emit("type")),
        // Attribute list `(...)`
        lit("(", "punct", { trans: g.push(attrs) }),
        // `&attributes(obj)`
        rule(
          p.seq(
            p.classifySpan((key) => p.seq("&", key(p.ident())), PUG_ATTRS_WORD, "plain", {
              requireHit: true,
            }),
            p.lit("(").emit("punct"),
            p.balanced("(", ")", { skip: jsSkip, body: { embedLookup: "js" }, closeKind: "punct" }),
          ),
        ),
        // Buffered / unescaped inline expression: `p= user.name`, `div!= html`
        rule(p.seq(p.choice("!=", "=").emit("punct"), jsLineTail)),
        // Block expansion: `li: a(href="/") Home`
        rule(p.seq(p.lit(":").emit("punct"), p.span(cs.ws)), { trans: g.to(root) }),
        // Self-closing tag or block-text dot (`script.`, `p.`)
        lit(["/", "."], "punct"),
        // Whitespace transitions to inline text for the rest of the line
        rule(p.span(cs.ws, { min: 1 }), { trans: g.to(text) }),
      );

    root.skipSpaces().rules(
      // Multi-line indented comments (`//-` unbuffered, `//` buffered)
      rule(
        p.indentBlock({
          header: () => p.seq(p.choice("//-", "//"), p.span(cs.not("\n")), p.newline()).emit("cmnt"),
          emit: "cmnt",
        }),
        { atLineStart: true },
      ),
      rule(p.seq(p.choice("//-", "//"), p.span(cs.not("\n"))).emit("cmnt")),
      // `doctype html`
      rule(
        p.seq(
          p.ident().classify(PUG_DOCTYPE_WORD, "plain", { requireHit: true }),
          p.opt(p.seq(p.span(cs.ws, { min: 1 }), p.span(cs.not("\n")).emit("type"))),
        ),
        { atLineStart: true },
      ),
      // `else if cond`
      rule(
        p.seq(
          p.ident().classify(PUG_ELSE_WORD, "plain", { requireHit: true }),
          p.span(cs.ws, { min: 1 }),
          p.lit("if").emit("kwd"),
          p.wordEnd(),
          jsLineTail,
        ),
        { atLineStart: true },
      ),
      // Control keywords with JS expression on rest of line: `if`, `unless`, `case`, `when`, `while`, `each`, `for`
      rule(
        p.seq(
          p.ident().classify(PUG_JS_EXPR_KWDS, "plain", { requireHit: true }),
          p.wordEnd(),
          jsLineTail,
        ),
        { atLineStart: true },
      ),
      // Standalone control keywords: `else`, `default`
      rule(
        p.seq(p.ident().classify(PUG_PLAIN_KWDS, "plain", { requireHit: true }), p.wordEnd()),
        { atLineStart: true },
      ),
      // `block`, `append`, `prepend`
      rule(
        p.seq(
          p.ident().classify(PUG_BLOCK_KWDS, "plain", { requireHit: true }),
          p.wordEnd(),
          p.opt(
            p.seq(
              p.span(cs.ws, { min: 1 }),
              p.opt(
                p.seq(
                  p.ident().classify(PUG_BLOCK_WORD, "plain", { requireHit: true }),
                  p.span(cs.ws, { min: 1 }),
                ),
              ),
              p.ident(PUG_TAG_START, PUG_TAG_CONT).emit("func"),
            ),
          ),
        ),
        { atLineStart: true },
      ),
      // `extends layout.pug`, `include:markdown-it article.md`
      rule(
        p.seq(
          p.ident().classify(PUG_PATH_KWDS, "plain", { requireHit: true }),
          p.opt(p.seq(":", p.char(PUG_TAG_START), p.span(PUG_TAG_CONT)).emit("section")),
          p.span(cs.ws, { min: 1 }),
          p.span(cs.not("\n")).emit("str"),
        ),
        { atLineStart: true },
      ),
      // `mixin card(title, count=0)`
      rule(
        p.seq(
          p.ident().classify(PUG_MIXIN_WORD, "plain", { requireHit: true }),
          p.span(cs.ws, { min: 1 }),
          p.ident(PUG_TAG_START, PUG_TAG_CONT).emit("func"),
          p.opt(
            p.seq(
              p.lit("(").emit("punct"),
              p.balanced("(", ")", { skip: jsSkip, body: { embedLookup: "js" }, closeKind: "punct" }),
            ),
          ),
        ),
        { atLineStart: true },
      ),
      // Mixin call: `+card("Hello", 3)`
      rule(
        p.seq(
          p.lit("+").emit("oper"),
          p.ident(PUG_TAG_START, PUG_TAG_CONT).emit("func"),
          p.opt(
            p.seq(
              p.lit("(").emit("punct"),
              p.balanced("(", ")", { skip: jsSkip, body: { embedLookup: "js" }, closeKind: "punct" }),
            ),
          ),
        ),
        { atLineStart: true, trans: g.to(tagTail) },
      ),
      // Unbuffered / buffered JS code lines (`!= expr`, `= expr`, `- code`)
      rule(p.seq(p.choice("!=", "=", "-").emit("punct"), jsLineTail), { atLineStart: true }),
      // Piped plain text line (`| Hello #{name}`)
      lit("|", "punct", { atLineStart: true, trans: g.to(text) }),
      // Filter header (`:markdown-it`, `:coffee-script`)
      rule(p.seq(":", p.char(PUG_TAG_START), p.span(PUG_TAG_CONT)).emit("section"), {
        atLineStart: true,
      }),
      // Implicit div with `.class` or `#id` at line start
      rule(p.seq(p.char(cs.of(".#")), p.char(PUG_TAG_START.union("-")), p.span(PUG_TAG_CONT)).emit("type"), {
        atLineStart: true,
        trans: g.to(tagTail),
      }),
      // Tag name at line start or after block expansion `:`
      rule(p.seq(p.char(PUG_TAG_START), p.span(PUG_TAG_CONT)).emit("kwd"), {
        trans: g.to(tagTail),
      }),
    );
  },
);
