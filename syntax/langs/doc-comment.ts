import {
  cs,
  defineDerivedLang,
  defineLang,
  esc,
  identRule,
  lit,
  number,
  p,
  rule,
  sigilIdent,
  string,
  type SyntaxLang,
  words,
} from "../dsl/index.ts";

const DOC_TAG_CONT = cs.identCont.union("-");
const DOC_AT_PREV_NOT = cs.identCont.union("@");
const JS_DOC_START = cs.identStart.union("$");
const JS_DOC_CONT = cs.identCont.union("$");

const JSDOC_PARAM_TAGS = [
  "arg",
  "argument",
  "callback",
  "param",
  "prop",
  "property",
  "template",
  "typedef",
] as const;

const JSDOC_TYPE_TAGS = [
  "augments",
  "enum",
  "exception",
  "extends",
  "implements",
  "lends",
  "mixes",
  "modifies",
  "return",
  "returns",
  "satisfies",
  "this",
  "throws",
  "type",
  "yield",
  "yields",
] as const;

const JAVADOC_PARAM_TAGS = ["param", "property"] as const;
const JAVADOC_TYPE_TAGS = ["exception", "throws", "tparam"] as const;

const PHPDOC_TYPE_TAGS = [
  "extends",
  "implements",
  "mixin",
  "param",
  "phpstan-param",
  "phpstan-return",
  "phpstan-var",
  "property",
  "property-read",
  "property-write",
  "psalm-param",
  "psalm-return",
  "psalm-var",
  "return",
  "template",
  "template-contravariant",
  "template-covariant",
  "throws",
  "use",
  "var",
] as const;

const DOXY_PARAM_TAGS = ["param", "retval"] as const;
const DOXY_TYPE_TAGS = ["exception", "throws", "throw", "tparam"] as const;

const jsDocTagTable = words({ kwd: [...JSDOC_PARAM_TAGS, ...JSDOC_TYPE_TAGS].join(" ") });
const javaDocTagTable = words({ kwd: [...JAVADOC_PARAM_TAGS, ...JAVADOC_TYPE_TAGS].join(" ") });
const phpDocTagTable = words({ kwd: PHPDOC_TYPE_TAGS.join(" ") });
const doxyTagTable = words({ kwd: [...DOXY_PARAM_TAGS, ...DOXY_TYPE_TAGS, "a", "p"].join(" ") });

const jsDocTypeTable = words({
  kwd: "abstract asserts extends function import in infer is keyof new out readonly typeof",
  const: "false null true undefined",
});

const docIdent = p.seq(p.char(cs.identStart), p.span(cs.identCont));
const jsDocNamePat = p.seq(p.char(JS_DOC_START), p.span(JS_DOC_CONT.union(".")));
const docTypeRef = p.seq(docIdent, p.repeat(p.seq(p.choice("::", "."), docIdent)));

const docWs = rule(p.span(cs.ws, { min: 1 }).emit("cmnt"));
const docNlStay = rule(p.char(cs.of("\n")).emit("cmnt"));
const docLineStar = rule(p.seq(p.span(cs.ws), "*").emit("cmnt"), { atLineStart: true });

/** Inline `{@link Foo#bar label}` and `{@code ...}` / `{@inheritDoc}` tags. */
const inlineTagRules = [
  rule(
    p.seq(
      p.lit("{").emit("punct"),
      p.seq("@", p.choice("linkplain", "linkcode", "link"), p.notLook(p.char(DOC_TAG_CONT))).emit("kwd"),
      p.opt(
        p.seq(
          p.span(cs.ws, { min: 1 }).emit("cmnt"),
          p.notLook(p.seq(p.span(cs.alpha, { min: 1 }), "://")),
          p.choice(
            p.seq(p.lit("#").emit("punct"), docIdent.emit("var")),
            p.seq(
              p.seq(p.opt("\\"), p.char(JS_DOC_START), p.span(JS_DOC_CONT.union(".\\"))).emit("type"),
              p.opt(p.seq(p.choice("#", "::").emit("punct"), docIdent.emit("var"))),
            ),
          ),
        ),
      ),
      p.span(cs.not("}\n")).emit("cmnt"),
      p.opt(p.lit("}").emit("punct")),
    ),
  ),
  rule(
    p.seq(
      p.lit("{").emit("punct"),
      p.seq("@", p.char(cs.alpha), p.span(DOC_TAG_CONT)).emit("kwd"),
      p.span(cs.not("}\n")).emit("cmnt"),
      p.opt(p.lit("}").emit("punct")),
    ),
  ),
] as const;

const phpDocVarPat = p.seq(
  p.opt(p.choice(p.lit("&").emit("oper"), p.lit("...").emit("punct"))),
  p.seq("$", p.char(cs.identStart), p.span(cs.identCont)).emit("var"),
);

const doxyDirPat = p.seq(
  p.lit("[").emit("punct"),
  p.choice("in", "out").emit("kwd"),
  p.opt(
    p.seq(
      p.lit(",").emit("punct"),
      p.span(cs.ws).emit("cmnt"),
      p.choice("in", "out").emit("kwd"),
    ),
  ),
  p.lit("]").emit("punct"),
);

const docCommentBase = defineLang(
  {
    name: "doc-comment",
    group: "js",
    internal: true,
  },
  (g) => {
    const docNlPop = rule(p.char(cs.of("\n")).emit("cmnt"), { trans: g.pop() });

    // Entry mode 0: JSDoc (JS / JSX / TS / TSX / ArkTS).
    const jsdoc = g.mode("jsdoc");
    // Entry modes for derived internal dialects.
    const javadoc = g.mode("javadoc");
    const phpdoc = g.mode("phpdoc");
    const doxygen = g.mode("doxygen");

    // Shared JSDoc / PHPDoc `{ ... }` type expression mode.
    const jsDocType = g.mode("jsDocType");
    const jsDocNameExpect = g.mode("jsDocNameExpect");
    const jsDocParamExpect = g.mode("jsDocParamExpect");
    const jsDocTypeExpect = g.mode("jsDocTypeExpect");
    const jsDocTag = g.mode("jsDocTag");

    // Shared param-name / type-name modes for Javadoc & Doxygen.
    const docParamName = g.mode("docParamName");
    const docTypeName = g.mode("docTypeName");
    const javaDocTag = g.mode("javaDocTag");

    // PHPDoc type/var modes.
    const phpDocTag = g.mode("phpDocTag");
    const phpDocType = g.mode("phpDocType");
    const phpDocTypeAfter = g.mode("phpDocTypeAfter");
    const phpDocTypeAngle = g.mode("phpDocTypeAngle");
    const phpDocTypeParen = g.mode("phpDocTypeParen");

    // Doxygen tag/direction modes.
    const doxyAtTag = g.mode("doxyAtTag");
    const doxyParamHead = g.mode("doxyParamHead");

    jsDocType
      .defaultKind("cmnt")
      .rules(
        docLineStar,
        docWs,
        lit("}", "punct", { trans: g.pop() }),
        lit("{", "punct", { trans: g.push(jsDocType) }),
        string('"', { escape: esc.backslash("hex2", "u4", "uBrace") }),
        string("'", { escape: esc.backslash("hex2", "u4", "uBrace") }),
        string("`", { escape: esc.backslash("hex2", "u4", "uBrace") }),
        number(),
        lit("...", "punct"),
        lit("=>", "oper"),
        lit(["(", ")", "[", "]", ",", ":", ";", "."], "punct"),
        lit(["|", "&", "?", "!", "<", ">", "=", "*", "+", "-", "/"], "oper"),
        identRule({
          start: JS_DOC_START,
          cont: JS_DOC_CONT,
          table: jsDocTypeTable,
          fallback: "type",
        })
          .beforeTable(p.seq(p.opt("?"), ":", p.notLook(":")), "prop")
          .toRule(),
      );

    jsDocNameExpect
      .onDefault(g.popReconsume())
      .rules(
        docNlPop,
        docWs,
        rule(
          p.seq(
            p.lit("[").emit("punct"),
            p.span(cs.ws).emit("cmnt"),
            p.opt(p.lit("...").emit("punct")),
            jsDocNamePat.emit("var"),
            p.opt(
              p.seq(
                p.span(cs.ws).emit("cmnt"),
                p.lit("=").emit("oper"),
                p.span(cs.not("]\n")).emit("cmnt"),
              ),
            ),
            p.span(cs.ws).emit("cmnt"),
            p.opt(p.lit("]").emit("punct")),
          ),
          { trans: g.pop() },
        ),
        rule(p.seq(p.lit("...").emit("punct"), jsDocNamePat.emit("var")), { trans: g.pop() }),
        rule(jsDocNamePat.emit("var"), { trans: g.pop() }),
      );

    jsDocParamExpect
      .onDefault(g.toReconsume(jsDocNameExpect))
      .rules(
        docNlPop,
        docWs,
        lit("{", "punct", { trans: g.push(jsDocType, { returnTo: jsDocNameExpect }) }),
      );

    jsDocTypeExpect
      .onDefault(g.popReconsume())
      .rules(docNlPop, docWs, lit("{", "punct", { trans: g.to(jsDocType) }));

    jsDocTag
      .onDefault(g.popReconsume())
      .rules(
        identRule({
          start: cs.alpha,
          cont: DOC_TAG_CONT,
          table: jsDocTagTable,
          fallback: "kwd",
        })
          .onKind("kwd", g.to(jsDocTypeExpect))
          .onWords(JSDOC_PARAM_TAGS, g.to(jsDocParamExpect))
          .trans(g.pop())
          .toRule(),
      );

    jsdoc
      .defaultKind("cmnt")
      .rules(
        ...inlineTagRules,
        lit("@", "kwd", { prevNot: DOC_AT_PREV_NOT, nextIn: cs.alpha, trans: g.push(jsDocTag) }),
      );

    docParamName
      .onDefault(g.popReconsume())
      .rules(
        docNlPop,
        docWs,
        rule(
          p.seq(p.lit("<").emit("oper"), docIdent.emit("type"), p.lit(">").emit("oper")),
          { trans: g.pop() },
        ),
        rule(
          p.seq(p.lit("[").emit("punct"), docIdent.emit("var"), p.lit("]").emit("punct")),
          { trans: g.pop() },
        ),
        rule(docIdent.emit("var"), { trans: g.pop() }),
      );

    docTypeName
      .onDefault(g.popReconsume())
      .rules(
        docNlPop,
        docWs,
        rule(
          p.seq(p.lit("[").emit("punct"), docTypeRef.emit("type"), p.lit("]").emit("punct")),
          { trans: g.pop() },
        ),
        rule(docTypeRef.emit("type"), { trans: g.pop() }),
      );

    javaDocTag
      .onDefault(g.popReconsume())
      .rules(
        identRule({
          start: cs.alpha,
          cont: DOC_TAG_CONT,
          table: javaDocTagTable,
          fallback: "kwd",
        })
          .onKind("kwd", g.to(docTypeName))
          .onWords(JAVADOC_PARAM_TAGS, g.to(docParamName))
          .trans(g.pop())
          .toRule(),
      );

    javadoc
      .defaultKind("cmnt")
      .rules(
        ...inlineTagRules,
        lit("@", "kwd", { prevNot: DOC_AT_PREV_NOT, nextIn: cs.alpha, trans: g.push(javaDocTag) }),
      );

    phpDocTypeAngle
      .onDefault(g.popReconsume())
      .rules(
        docNlStay,
        docLineStar,
        docWs,
        lit(">", "oper", { trans: g.pop() }),
        lit("<", "oper", { trans: g.push(phpDocTypeAngle) }),
        lit("{", "punct", { trans: g.push(jsDocType) }),
        lit("(", "punct", { trans: g.push(phpDocTypeParen) }),
        string('"', { escape: esc.backslash() }),
        string("'", { escape: esc.backslash() }),
        number(),
        lit(["?", "|", "&"], "oper"),
        lit([",", ":", "[", "]", "\\", "."], "punct"),
        identRule({ start: cs.identStart, cont: DOC_TAG_CONT, fallback: "type" }).toRule(),
      );

    phpDocTypeParen
      .onDefault(g.popReconsume())
      .rules(
        docNlStay,
        docLineStar,
        docWs,
        lit(")", "punct", { trans: g.pop() }),
        lit("(", "punct", { trans: g.push(phpDocTypeParen) }),
        lit("<", "oper", { trans: g.push(phpDocTypeAngle) }),
        lit("{", "punct", { trans: g.push(jsDocType) }),
        string('"', { escape: esc.backslash() }),
        string("'", { escape: esc.backslash() }),
        number(),
        sigilIdent("$", { emit: "var" }),
        lit(["?", "|", "&", "="], "oper"),
        lit(["...", ",", ":", "[", "]", "\\", "."], "punct"),
        identRule({ start: cs.identStart, cont: DOC_TAG_CONT, fallback: "type" }).toRule(),
      );

    phpDocTypeAfter
      .onDefault(g.popReconsume())
      .rules(
        docNlPop,
        docWs,
        rule(phpDocVarPat, { trans: g.pop() }),
        lit(["|", "&"], "oper", { trans: g.to(phpDocType) }),
        lit("\\", "punct", { trans: g.to(phpDocType) }),
        lit("[]", "punct"),
        lit("<", "oper", { trans: g.push(phpDocTypeAngle) }),
        lit("{", "punct", { trans: g.push(jsDocType) }),
        lit("(", "punct", { trans: g.push(phpDocTypeParen) }),
        lit(":", "punct", { prevIn: cs.of(")"), trans: g.to(phpDocType) }),
      );

    phpDocType
      .onDefault(g.popReconsume())
      .rules(
        docNlPop,
        docWs,
        rule(phpDocVarPat, { trans: g.pop() }),
        lit(["?", "|", "&"], "oper"),
        lit("\\", "punct"),
        lit("(", "punct", { trans: g.push(phpDocTypeParen, { returnTo: phpDocTypeAfter }) }),
        string('"', { escape: esc.backslash(), trans: g.to(phpDocTypeAfter) }),
        string("'", { escape: esc.backslash(), trans: g.to(phpDocTypeAfter) }),
        number({ trans: g.to(phpDocTypeAfter) }),
        identRule({
          start: cs.identStart,
          cont: DOC_TAG_CONT,
          fallback: "type",
          trans: g.to(phpDocTypeAfter),
        }).toRule(),
      );

    phpDocTag
      .onDefault(g.popReconsume())
      .rules(
        identRule({
          start: cs.alpha,
          cont: DOC_TAG_CONT,
          table: phpDocTagTable,
          fallback: "kwd",
        })
          .onKind("kwd", g.to(phpDocType))
          .trans(g.pop())
          .toRule(),
      );

    phpdoc
      .defaultKind("cmnt")
      .rules(
        ...inlineTagRules,
        lit("@", "kwd", { prevNot: DOC_AT_PREV_NOT, nextIn: cs.alpha, trans: g.push(phpDocTag) }),
      );

    doxyParamHead
      .onDefault(g.toReconsume(docParamName))
      .rules(docNlPop, docWs, rule(doxyDirPat, { trans: g.to(docParamName) }));

    doxyAtTag
      .onDefault(g.popReconsume())
      .rules(
        identRule({
          start: cs.alpha,
          cont: DOC_TAG_CONT,
          table: doxyTagTable,
          fallback: "kwd",
        })
          .onKind("kwd", g.to(docTypeName))
          .onWords(DOXY_PARAM_TAGS, g.to(doxyParamHead))
          .onWords(["a", "p"], g.to(docParamName))
          .trans(g.pop())
          .toRule(),
      );

    doxygen
      .defaultKind("cmnt")
      .rules(
        lit("@", "kwd", { prevNot: DOC_AT_PREV_NOT, nextIn: cs.alpha, trans: g.push(doxyAtTag) }),
        rule(
          p.seq("\\", p.choice(...DOXY_PARAM_TAGS), p.notLook(p.char(cs.identCont))).emit("kwd"),
          { prevNot: cs.identCont.union("\\"), trans: g.push(doxyParamHead) },
        ),
        rule(
          p.seq("\\", p.choice(...DOXY_TYPE_TAGS), p.notLook(p.char(cs.identCont))).emit("kwd"),
          { prevNot: cs.identCont.union("\\"), trans: g.push(docTypeName) },
        ),
        rule(
          p.seq("\\", p.char(cs.of("ap")), p.look(p.char(cs.ws))).emit("kwd"),
          { prevNot: cs.identCont.union("\\"), trans: g.push(docParamName) },
        ),
        rule(
          p.seq("\\", p.char(cs.alpha), p.char(cs.alpha), p.span(cs.identCont)).emit("kwd"),
          { prevNot: cs.identCont.union("\\") },
        ),
        rule(
          p.seq("\\", p.char(cs.of("bcen")), p.look(p.char(cs.allWs))).emit("kwd"),
          { prevNot: cs.identCont.union("\\") },
        ),
      );
  },
);

export default [
  docCommentBase,
  defineDerivedLang({
    name: "doc-javadoc",
    group: "app",
    internal: true,
    baseLang: "doc-comment",
    entryMode: "javadoc",
  }),
  defineDerivedLang({
    name: "doc-phpdoc",
    group: "app",
    internal: true,
    baseLang: "doc-comment",
    entryMode: "phpdoc",
  }),
  defineDerivedLang({
    name: "doc-doxygen",
    group: "systems",
    internal: true,
    baseLang: "doc-comment",
    entryMode: "doxygen",
  }),
] satisfies readonly SyntaxLang[];
