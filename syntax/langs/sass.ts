import {
  blockComment,
  cs,
  cssAttrSelector,
  cssPrefixed,
  cssStrEsc,
  defineLang,
  identRule,
  lineComment,
  lit,
  p,
  rule,
  type SyntaxRule,
  words,
} from "../dsl/index.ts";

const SASS_START = cs.identStart.union("-");
const SASS_CONT = cs.hyphenIdent;

const SASS_WORDS = words({
  kwd: "and or not from through to in as with show hide",
  const: "inherit initial unset none auto true false null",
});

const sassIdent = identRule({ start: SASS_START, cont: SASS_CONT, table: SASS_WORDS }).onFallback(
  "(",
  "func",
  { noSpace: true },
);

const sassHexOrId = rule(
  p.choice(
    p.seq(
      "#",
      p.choice(
        p.span(cs.hex, { min: 8, max: 8 }),
        p.span(cs.hex, { min: 6, max: 6 }),
        p.span(cs.hex, { min: 4, max: 4 }),
        p.span(cs.hex, { min: 3, max: 3 }),
      ),
      p.notLook(p.char(SASS_CONT)),
    ).emit("num"),
    p.seq("#", p.char(SASS_CONT), p.span(SASS_CONT)).emit("type"),
  ),
);

const sassEscChar = p.seq(
  "\\",
  p.choice(p.seq(p.span(cs.hex, { min: 1, max: 6 }), p.opt(p.char(cs.ws))), p.char(cs.not("\n"))),
);

const sassClassIdent = rule(
  p.seq(
    p
      .seq(
        ".",
        p.choice(p.char(SASS_START), sassEscChar),
        p.repeat(p.choice(p.span(SASS_CONT, { min: 1 }), sassEscChar)),
      )
      .emit("type"),
    p.notLook("("),
  ),
);

const sassCustomPropName = p.seq("--", p.span(SASS_CONT, { min: 1 }));
const sassCustomProp = rule(
  p.choice(
    p.seq(sassCustomPropName.emit("prop"), p.look(p.seq(p.span(cs.ws), ":"))),
    sassCustomPropName.emit("var"),
  ),
);

export default defineLang(
  {
    name: "sass",
    group: "web",
    extensions: ["sass"],
  },
  (g) => {
    const root = g.mode("root");
    const interp = g.mode("sassInterp");
    const urlBody = g.mode("sassUrl");

    urlBody
      .defaultKind("str")
      .onNewline(g.pop())
      .rules(
        lit(")", "punct", { trans: g.pop() }),
        lit("#{", "kwd", { trans: g.push(interp) }),
        rule(sassEscChar.emit("esc")),
        // Keep trailing horizontal spaces before `)` or EOL plain.
        rule(p.seq(p.span(cs.ws, { min: 1 }).emit("plain"), p.look(p.choice(")", p.atEol())))),
      );

    const sassUnquotedUrl = rule(
      p.seq(
        p.litFold("url").emit("func"),
        p.lit("(").emit("punct"),
        p.span(cs.ws),
        p.notLook(p.char(cs.of("\"'$"))),
      ),
      { prevNot: cs.hyphenIdent, trans: g.push(urlBody) },
    );

    const dbl = g.interpString("sassDblStr", {
      close: '"',
      exprOpener: "#{",
      exprMode: interp,
      extraRules: [cssStrEsc],
    });
    const sgl = g.interpString("sassSglStr", {
      close: "'",
      exprOpener: "#{",
      exprMode: interp,
      extraRules: [cssStrEsc],
    });

    const strRules: SyntaxRule[] = [
      lit('"', "str", { trans: g.push(dbl) }),
      lit("'", "str", { trans: g.push(sgl) }),
      lit("#{", "kwd", { trans: g.push(interp) }),
    ];

    const singleLineBlockCmnt = rule(
      p
        .seq(
          "/*",
          p.repeat(p.choice(p.span(cs.not("*\n"), { min: 1 }), p.seq("*", p.notLook("/")))),
          "*/",
        )
        .emit("cmnt"),
    );

    const sharedHead: SyntaxRule[] = [
      singleLineBlockCmnt,
      lineComment("//"),
      ...strRules,
      cssPrefixed("@", { emit: "kwd" }),
      cssPrefixed("$", { emit: "var" }),
      sassHexOrId,
    ];

    const attrRule = cssAttrSelector(g, {
      prefix: "sass_",
      start: SASS_START,
      cont: SASS_CONT,
      comments: [singleLineBlockCmnt, lineComment("//")],
      strings: strRules,
    });

    const sharedTail: SyntaxRule[] = [
      lit(["!important", "!default", "!global", "!optional"], "kwd"),
      attrRule,
      lit(["(", ")", "]", ",", ":"], "punct"),
      lit(["==", "!=", "<=", ">=", "~=", "|=", "^=", "$=", "*=", ">", "+", "~", "=", "*", "&", "|", "/", "%"], "oper"),
      lit("-", "oper", { requireSpaceAfter: true }),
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
      sassClassIdent,
      lit(".", "punct"),
      sassCustomProp,
      sassUnquotedUrl,
    ];

    interp.skipSpaces().rules(
      lit("}", "kwd", { trans: g.pop() }),
      blockComment("/*", "*/"),
      ...sharedHead.slice(1),
      ...sharedTail,
      sassIdent.toRule(),
    );

    root.skipSpaces().rules(
      // Indented Sass single-line `/* ... */` before indent-based multi-line `/*` / `//` comments.
      singleLineBlockCmnt,
      rule(
        p.indentBlock({
          header: () => p.seq(p.choice("/*", "//"), p.span(cs.not("\n")), p.newline()).emit("cmnt"),
          emit: "cmnt",
        }),
        { atLineStart: true },
      ),
      // Indented Sass mixin definition (=name) and include (+name) shorthands at line start
      // (no space after `=`/`+`, so CSS adjacent sibling combinator `+ p` stays an operator).
      rule(
        p.seq(
          p.char(cs.of("=+")).emit("kwd"),
          p.seq(p.char(SASS_START), p.span(SASS_CONT)).emit("func"),
        ),
        { atLineStart: true },
      ),
      ...sharedHead.slice(1),
      cssPrefixed("::", { emit: "kwd" }),
      cssPrefixed(":", { emit: "kwd" }),
      ...sharedTail,
      // Property name: `ident:` followed by whitespace or EOL (for nested properties like `font:\n  size: 14px`).
      sassIdent.onFallback(p.seq(":", p.choice(p.char(cs.ws), p.atEol())), "prop"),
    );
  },
);
