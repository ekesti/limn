import {
  blockComment,
  CODE_OPER,
  cs,
  defineLang,
  esc,
  hexFloat,
  ident,
  identRule,
  lineComment,
  lit,
  number,
  p,
  rule,
  skip,
  string,
  type SyntaxRule,
  words,
} from "../dsl/index.ts";

const TEMPL_KEYWORDS =
  "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var templ css script";
const GO_TYPES =
  "any bool byte comparable complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr";
const GO_CONSTS = "true false nil iota";

const templTable = words({ kwd: TEMPL_KEYWORDS, type: GO_TYPES, const: GO_CONSTS });
const templCtrlWords = words({ kwd: "if for switch" });
const templCaseWord = words({ kwd: "case" });
const templDefaultWord = words({ kwd: "default" });
const templElseWord = words({ kwd: "else" });
const goEsc = esc.backslash("hex2", "u4", "u8", "oct3");

const TAG_START = cs.alpha.union("_");
const TAG_CONT = cs.identCont.union("-:.");
const ATTR_NAME = cs.identCont.union("-:@.");

const goSkip = skip()
  .quote('"')
  .quote("'")
  .quote("`", { multiline: true, raw: true })
  .lineComment("//")
  .blockComment("/*", "*/");

export default defineLang(
  {
    name: "templ",
    group: "web",
    extensions: ["templ"],
  },
  (g) => {
    const root = g.mode("root");
    const afterDot = g.afterDot();
    const templHead = g.mode("templHead");
    const cssHead = g.mode("templCssHead");
    const scriptHead = g.mode("templScriptHead");
    const templBody = g.mode("templBody");
    const templAfterBlock = g.mode("templAfterBlock");
    const templCssBody = g.mode("templCssBody");
    const decl = g.mode("templDecl");
    const openTag = g.mode("templOpenTag");
    const closeTag = g.mode("templCloseTag");
    const closeTagEnd = g.mode("templCloseTagEnd");
    const tagAttrs = g.mode("templTagAttrs");
    const attrEq = g.mode("templAttrEq");
    const attrVal = g.mode("templAttrVal");
    const htmlBody = g.mode("templHtmlBody");

    const goBraceEmbed = (tr?: ReturnType<typeof g.to>): SyntaxRule =>
      rule(
        p.seq(
          p.lit("{").emit("punct"),
          p.balanced("{", "}", {
            skip: goSkip,
            body: { embedLookup: "go" },
            closeKind: "punct",
          }),
        ),
        tr ? { trans: tr } : undefined,
      );

    const goParenEmbed: SyntaxRule = rule(
      p.seq(
        p.lit("(").emit("punct"),
        p.balanced("(", ")", {
          skip: goSkip,
          body: { embedLookup: "go" },
          closeKind: "punct",
        }),
      ),
    );

    const ctrlBlockLine: SyntaxRule = rule(
      p.seq(
        p.span(cs.ws),
        p.ident().classify(templCtrlWords, "plain", { requireHit: true }),
        p.look(p.limit(160, p.seq(p.span(cs.not("\n{")), "{"))),
        p.until("{", { body: { embedLookup: "go" } }),
        p.lit("{").emit("punct"),
      ),
      { atLineStart: true, trans: g.push(templBody) },
    );

    const caseLine: SyntaxRule = rule(
      p.seq(
        p.span(cs.ws),
        p.ident().classify(templCaseWord, "plain", { requireHit: true }),
        p.look(p.limit(160, p.seq(p.span(cs.not("\n:")), ":"))),
        p.until(":", { body: { embedLookup: "go" } }),
        p.lit(":").emit("punct"),
      ),
      { atLineStart: true },
    );

    const defaultLine: SyntaxRule = rule(
      p.seq(
        p.span(cs.ws),
        p.ident().classify(templDefaultWord, "plain", { requireHit: true }),
        p.span(cs.ws),
        p.lit(":").emit("punct"),
      ),
      { atLineStart: true },
    );

    const componentCall: SyntaxRule = rule(
      p.seq(
        p.lit("@").emit("kwd"),
        p
          .seq(
            p.ident(),
            p.repeat(
              p.choice(
                p.seq(".", p.ident()),
                p.seq("(", p.balanced("(", ")", { skip: goSkip, requireClose: true })),
                p.seq("[", p.balanced("[", "]", { skip: goSkip, requireClose: true })),
              ),
            ),
          )
          .embedLookup("go"),
      ),
      { prevNot: cs.identCont },
    );

    const templInnerRules: SyntaxRule[] = [
      blockComment("<!--", "-->"),
      lineComment("//"),
      blockComment("/*", "*/"),
      lit("<!", "section", { trans: g.push(decl) }),
      rule(p.seq("&", p.span(cs.identCont.union("#"), { min: 1, max: 11 }), ";").emit("esc")),
      componentCall,
      ctrlBlockLine,
      caseLine,
      defaultLine,
      goBraceEmbed(),
      lit("</", "punct", { nextIn: TAG_START, trans: g.push(closeTag) }),
      lit("<", "punct", { nextIn: TAG_START, trans: g.push(openTag) }),
    ];

    decl.defaultKind("section").rules(lit(">", "section", { trans: g.pop() }));

    openTag.onDefault(g.popReconsume()).rules(
      ident({ start: cs.lower.union("_"), cont: TAG_CONT, fallback: "kwd", trans: g.to(tagAttrs) }),
      ident({ start: cs.upper, cont: TAG_CONT, fallback: "type", trans: g.to(tagAttrs) }),
    );

    closeTag.onDefault(g.popReconsume()).rules(
      ident({
        start: cs.lower.union("_"),
        cont: TAG_CONT,
        fallback: "kwd",
        trans: g.to(closeTagEnd),
      }),
      ident({ start: cs.upper, cont: TAG_CONT, fallback: "type", trans: g.to(closeTagEnd) }),
    );

    closeTagEnd
      .skipSpaces()
      .onDefault(g.popReconsume())
      .rules(lit(">", "punct", { trans: g.pop() }));

    tagAttrs.skipSpaces().rules(
      lineComment("//"),
      blockComment("/*", "*/"),
      lit("/>", "punct", { trans: g.pop() }),
      lit(">", "punct", { trans: g.to(htmlBody) }),
      rule(
        p.seq(
          p.lit("if").emit("kwd"),
          p.wordEnd(),
          p.look(p.limit(128, p.seq(p.span(cs.not("\n{")), "{"))),
          p.until("{", { body: { embedLookup: "go" } }),
          p.lit("{").emit("punct"),
        ),
        { trans: g.push(tagAttrs) },
      ),
      lit("}", "punct", { trans: g.pop() }),
      goBraceEmbed(),
      ident({
        start: cs.identStart.union("@:"),
        cont: ATTR_NAME,
        fallback: "prop",
        trans: g.to(attrEq),
      }),
    );

    attrEq
      .skipSpaces()
      .onDefault(g.toReconsume(tagAttrs))
      .rules(lit("=", "oper", { trans: g.to(attrVal) }));

    attrVal
      .skipSpaces()
      .onDefault(g.toReconsume(tagAttrs))
      .rules(
        string('"', { escape: esc.none, multiline: true, trans: g.to(tagAttrs) }),
        string("'", { escape: esc.none, multiline: true, trans: g.to(tagAttrs) }),
        goBraceEmbed(g.to(tagAttrs)),
      );

    htmlBody.rules(
      blockComment("<!--", "-->"),
      lineComment("//"),
      blockComment("/*", "*/"),
      rule(p.seq("&", p.span(cs.identCont.union("#"), { min: 1, max: 11 }), ";").emit("esc")),
      componentCall,
      ctrlBlockLine,
      caseLine,
      defaultLine,
      goBraceEmbed(),
      lit("</", "punct", { nextIn: TAG_START, trans: g.to(closeTag) }),
      lit("<", "punct", { nextIn: TAG_START, trans: g.push(openTag) }),
    );

    templAfterBlock
      .skipSpaces()
      .onNewline(g.pop())
      .onDefault(g.popReconsume())
      .rules(
        rule(
          p.seq(
            p.ident().classify(templElseWord, "plain", { requireHit: true }),
            p.span(cs.ws, { min: 1 }),
            p.lit("if").emit("kwd"),
            p.wordEnd(),
            p.look(p.limit(160, p.seq(p.span(cs.not("\n{")), "{"))),
            p.until("{", { body: { embedLookup: "go" } }),
            p.lit("{").emit("punct"),
          ),
          { trans: g.to(templBody) },
        ),
        rule(
          p.seq(
            p.ident().classify(templElseWord, "plain", { requireHit: true }),
            p.span(cs.allWs),
            p.lit("{").emit("punct"),
          ),
          { trans: g.to(templBody) },
        ),
      );

    templBody.rules(
      lit("}", "punct", { trans: g.to(templAfterBlock) }),
      ...templInnerRules,
    );

    templCssBody.skipSpaces().rules(
      lit("}", "punct", { trans: g.pop() }),
      lineComment("//"),
      blockComment("/*", "*/"),
      goBraceEmbed(),
      string('"', { escape: goEsc }),
      string("'", { escape: goEsc }),
      rule(
        p.seq(
          p.ident(cs.identStart.union("-"), cs.hyphenIdent).emit("prop"),
          p.look(p.seq(p.span(cs.ws), ":")),
        ),
      ),
      rule(
        p
          .seq(
            p.opt("-"),
            p.choice(p.seq(".", p.char(cs.digit)), p.char(cs.digit)),
            p.span(cs.digit.union(".")),
            p.span(cs.alpha.union("%")),
          )
          .emit("num"),
        { prevNot: cs.identCont },
      ),
      rule(p.seq("#", p.span(cs.hex, { min: 3, max: 8 })).emit("num")),
      lit([":", ";", ",", "(", ")"], "punct"),
    );

    templHead
      .skipSpaces()
      .onDefault(g.popReconsume())
      .rules(
        lineComment("//"),
        blockComment("/*", "*/"),
        goParenEmbed,
        rule(p.ident().emit("func")),
        lit("{", "punct", { trans: g.to(templBody) }),
      );

    cssHead
      .skipSpaces()
      .onDefault(g.popReconsume())
      .rules(
        lineComment("//"),
        blockComment("/*", "*/"),
        goParenEmbed,
        rule(p.ident().emit("func")),
        lit("{", "punct", { trans: g.to(templCssBody) }),
      );

    scriptHead
      .skipSpaces()
      .onDefault(g.popReconsume())
      .rules(
        lineComment("//"),
        blockComment("/*", "*/"),
        goParenEmbed,
        rule(p.ident().emit("func")),
        rule(
          p.seq(
            p.lit("{").emit("punct"),
            p.balanced("{", "}", {
              skip: goSkip,
              body: { embedLookup: "js" },
              closeKind: "punct",
            }),
          ),
          { trans: g.pop() },
        ),
      );

    root.skipSpaces().rules(
      lineComment("//"),
      blockComment("/*", "*/"),
      string('"', { escape: goEsc }),
      string("'", { escape: goEsc }),
      string("`", { escape: esc.none, multiline: true }),
      hexFloat({ sep: "_", suffix: "i" }),
      number({ suffix: "i" }),
      lit(["...", ":=", "<-"], "oper"),
      lit(".", "punct", { trans: g.push(afterDot) }),
      identRule({ table: templTable, callParen: true, fallback: "var" })
        .onWord("templ", g.push(templHead))
        .onWord("css", g.push(cssHead))
        .onWord("script", g.push(scriptHead))
        .toRule(),
      lit(["(", ")", "[", "]", "{", "}", ",", ";", ":"], "punct"),
      lit(CODE_OPER, "oper"),
    );
  },
);
