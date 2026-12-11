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

const STYL_START = cs.identStart.union("-");
const STYL_CONT = cs.hyphenIdent;

const STYL_WORDS = words({
  kwd: "if else unless for in return and or not is isnt defined from to",
  const: "true false null inherit initial unset none auto transparent currentColor",
});

const stylIdent = identRule({ start: STYL_START, cont: STYL_CONT, table: STYL_WORDS }).onFallback(
  "(",
  "func",
  { noSpace: true },
);

const stylHexOrId = rule(
  p.choice(
    p
      .seq(
        "#",
        p.choice(
          p.span(cs.hex, { min: 8, max: 8 }),
          p.span(cs.hex, { min: 6, max: 6 }),
          p.span(cs.hex, { min: 4, max: 4 }),
          p.span(cs.hex, { min: 3, max: 3 }),
        ),
        p.notLook(p.char(STYL_CONT)),
      )
      .emit("num"),
    p.seq("#", p.char(STYL_CONT), p.span(STYL_CONT)).emit("type"),
  ),
);

const stylEscChar = p.seq(
  "\\",
  p.choice(p.seq(p.span(cs.hex, { min: 1, max: 6 }), p.opt(p.char(cs.ws))), p.char(cs.not("\n"))),
);

const stylClassIdent = rule(
  p.seq(
    p
      .seq(
        ".",
        p.choice(p.char(STYL_START), stylEscChar),
        p.repeat(p.choice(p.span(STYL_CONT, { min: 1 }), stylEscChar)),
      )
      .emit("type"),
    p.notLook("("),
  ),
);

const stylCustomPropName = p.seq("--", p.span(STYL_CONT, { min: 1 }));
const stylCustomProp = rule(
  p.choice(
    p.seq(stylCustomPropName.emit("prop"), p.look(p.seq(p.span(cs.ws), ":"))),
    stylCustomPropName.emit("var"),
  ),
);

const stylNumRule = rule(
  p
    .seq(
      p.opt("-"),
      p.choice(
        p.seq(".", p.span(cs.digit, { min: 1 })),
        p.seq(p.span(cs.digit, { min: 1 }), p.opt(p.seq(".", p.span(cs.digit, { min: 1 })))),
      ),
      p.span(cs.alpha.union("%")),
    )
    .emit("num"),
  { prevNot: cs.identCont },
);

export default defineLang(
  {
    name: "stylus",
    aliases: ["styl"],
    group: "web",
    extensions: ["styl", "stylus"],
  },
  (g) => {
    const root = g.mode("root");
    const urlBody = g.mode("stylUrl");

    urlBody
      .defaultKind("str")
      .onNewline(g.pop())
      .rules(
        lit(")", "punct", { trans: g.pop() }),
        rule(stylEscChar.emit("esc")),
        rule(p.seq(p.span(cs.ws, { min: 1 }).emit("plain"), p.look(p.choice(")", p.atEol())))),
      );

    const stylUnquotedUrl = rule(
      p.seq(
        p.litFold("url").emit("func"),
        p.lit("(").emit("punct"),
        p.span(cs.ws),
        p.notLook(p.char(cs.of("\"'$"))),
      ),
      { prevNot: cs.hyphenIdent, trans: g.push(urlBody) },
    );

    const dbl = g.interpString("stylDblStr", {
      close: '"',
      extraRules: [cssStrEsc],
    });
    const sgl = g.interpString("stylSglStr", {
      close: "'",
      extraRules: [cssStrEsc],
    });

    const strRules: SyntaxRule[] = [
      lit('"', "str", { trans: g.push(dbl) }),
      lit("'", "str", { trans: g.push(sgl) }),
    ];

    const attrRule = cssAttrSelector(g, {
      prefix: "styl_",
      start: STYL_START,
      cont: STYL_CONT,
      comments: [blockComment("/*", "*/"), lineComment("//")],
      strings: strRules,
    });

    // Stylus variable assignment (`primary-color = #3498db`, `gap ?= 8px`, `val := 1`)
    const stylVarAssign = rule(
      p.seq(
        p.seq(p.char(STYL_START), p.span(STYL_CONT)).emit("var"),
        p.look(p.seq(p.span(cs.ws, { min: 1 }), p.choice(":=", "?=", "+=", "-=", "*=", "/=", "%=", p.seq("=", p.notLook("="))))),
      ),
      { prevNot: cs.hyphenIdent },
    );

    // Colon-less Stylus property followed by value (`padding 12px 16px`, `color $primary`, `background #fff`)
    const stylColonlessPropLook = p.seq(
      p.span(cs.ws, { min: 1 }),
      p.choice(
        p.seq(p.opt("-"), p.char(cs.digit)),
        p.seq(".", p.char(cs.digit)),
        "#",
        "$",
        '"',
        "'",
        p.seq(p.char(STYL_START), p.span(STYL_CONT), "("),
      ),
    );

    root.skipSpaces().rules(
      blockComment("/*", "*/"),
      lineComment("//"),
      ...strRules,
      cssPrefixed("@", { emit: "kwd" }),
      cssPrefixed("$", { emit: "var" }),
      stylHexOrId,
      cssPrefixed("::", { emit: "kwd" }),
      cssPrefixed(":", { emit: "kwd" }),
      lit("!important", "kwd"),
      attrRule,
      lit(["...", ".."], "oper"),
      lit(
        [
          "==",
          "!=",
          "<=",
          ">=",
          ":=",
          "?=",
          "+=",
          "-=",
          "*=",
          "/=",
          "%=",
          "**",
          "&&",
          "||",
          "~=",
          "|=",
          "^=",
          "$=",
        ],
        "oper",
      ),
      lit([">", "+", "~", "=", "*", "&", "|", "/", "%", "?", "!"], "oper"),
      lit("-", "oper", { requireSpaceAfter: true }),
      lit(["{", "}", "(", ")", "]", ",", ";", ":"], "punct"),
      stylNumRule,
      stylClassIdent,
      lit(".", "punct"),
      stylCustomProp,
      stylUnquotedUrl,
      stylVarAssign,
      stylIdent
        .onFallback(p.seq(":", p.choice(p.char(cs.ws), p.atEol())), "prop")
        .onFallback(stylColonlessPropLook, "prop", { noSpace: true })
        .atLineStart(true),
      stylIdent.onFallback(p.seq(":", p.choice(p.char(cs.ws), p.atEol())), "prop"),
    );
  },
);
