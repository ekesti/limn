import {
  bracketAttr,
  charLiteral,
  codeLang,
  cs,
  esc,
  identRule,
  lit,
  p,
  rule,
  sigilIdent,
  strSpec,
  words,
} from "../dsl/index.ts";

const rsCharLits = [
  charLiteral({ prefix: "b", escape: esc.backslash("hex2") }),
  charLiteral({ escape: esc.backslash("hex2", "uBrace") }),
] as const;
const rsLifetime = sigilIdent("'", { table: words({ kwd: "static" }), emit: "type" });
const rsIdentPat = p.seq(p.char(cs.identStart), p.span(cs.identCont));
const rsRawIdentPat = p.seq("r#", p.char(cs.identStart), p.span(cs.identCont));
const rsFieldKeywords = words({ kwd: "pub crate super self in where" });

export default codeLang({
  name: "rs",
  aliases: ["rust"],
  group: "systems",
  extensions: ["rs"],
  afterDotKeywords: "await",
  dotLeadingNumber: false,
  rules: (g, ctx) => {
    const rsAttr = bracketAttr(g, ctx, ["#[", "#!["]);
    const rsStructTail = g.mode("rsStructTail");
    const rsStructBody = g.mode("rsStructBody");
    const rsComments = [
      rule(p.seq("//", p.span(cs.not("\n"))).emit("cmnt")),
      rule(p.seq("/*", p.until("*/", { consumeClose: true })).emit("cmnt")),
    ] as const;

    rsStructBody
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        ...rsComments,
        rsAttr,
        lit("}", "punct", { trans: g.pop() }),
        lit(",", "punct"),
        lit(":", "punct", { trans: g.push(ctx.typeExpect!) }),
        lit(["(", ")"], "punct"),
        rule(p.seq(rsRawIdentPat.emit("prop"), p.look(p.seq(p.span(cs.ws), ":", p.notLook(":"))))),
        rule(rsRawIdentPat.emit("var")),
        rule(p.seq(rsIdentPat.emit("prop"), p.look(p.seq(p.span(cs.ws), ":", p.notLook(":"))))),
        identRule({ table: rsFieldKeywords, fallback: "var" }).toRule(),
      );

    rsStructTail
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        ...rsComments,
        lit("<", "oper", { trans: g.push(ctx.typeParams!) }),
        lit("{", "punct", { trans: g.to(rsStructBody) }),
        lit(";", "punct", { trans: g.pop() }),
        lit("(", "punct", { trans: g.to(ctx.typeExpect!) }),
      );

    const rsStructHead = g.expect(
      "rsStructHead",
      ...rsComments,
      rule(rsRawIdentPat.emit("type"), { trans: g.to(rsStructTail) }),
      rule(rsIdentPat.emit("type"), { trans: g.to(rsStructTail) }),
    );

    return [
      rsAttr,
      rule(
        p
          .delimited({
            open: p.choice("br", "cr", "r"),
            capture: p.span(cs.of("#")),
            openAfter: '"',
            closePre: '"',
          })
          .emit("str"),
      ),
      ...rsCharLits,
      rsLifetime,
      lit("'", "punct"),
      lit("@", "oper"),
      // `struct Row { value: Foo }`
      rule(p.seq(p.lit("struct").emit("kwd"), p.notLook(p.char(cs.identCont))), {
        prevNot: cs.identCont,
        trans: g.push(rsStructHead),
      }),
      // `let Point { x, y } = p` — struct pattern constructor after `let`.
      rule(
        p.seq(
          p.lit("let").emit("kwd"),
          p.span(cs.ws, { min: 1 }),
          rsIdentPat.emit("type"),
          p.look(p.seq(p.span(cs.ws), "{")),
        ),
        { prevNot: cs.identCont },
      ),
      // Keep `const fn` / `const unsafe` / `const extern` out of `varExpect`.
      rule(
        p.seq(
          p.lit("const").emit("kwd"),
          p.look(
            p.seq(
              p.span(cs.ws, { min: 1 }),
              p.choice("fn", "unsafe", "extern"),
              p.notLook(p.char(cs.identCont)),
            ),
          ),
        ),
        { prevNot: cs.identCont },
      ),
      rule(p.seq(p.lit("::").emit("punct"), p.lit("<").emit("oper")), {
        trans: g.push(ctx.typeParams!),
      }),
    ];
  },
  words: {
    keywords:
      "as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while yield",
    softKeywords: "union",
    types:
      "bool char f32 f64 i8 i16 i32 i64 i128 isize str u8 u16 u32 u64 u128 usize Box Option Result String Vec Cow Arc Rc",
    constants: "true false None Some Ok Err",
    typeAfter: "enum union trait impl dyn as",
    typeAliasAfter: "type",
    typeAfterArrow: true,
    typePathSep: "::",
    typeGroupOpen: ["(", "["],
    typeModifiers: "mut const dyn impl",
    typePrefixRules: [lit(["&", "*"], "oper"), rsLifetime],
    typeParamRules: [...rsCharLits, rsLifetime],
    funcAfter: "fn",
    paramTypes: "colon",
    varAfter: "const let static",
    varTyped: true,
    varModifiers: "mut ref",
    rawIdent: p.seq("r#", p.char(cs.identStart), p.span(cs.identCont)),
    genericCall: "<>",
    checks: [
      {
        when: "onFallback",
        match: p.seq("!", p.choice(p.atLimit(), p.look(p.char(cs.allWs.union("([{"))))),
        emit: "func",
        consume: true,
      },
    ],
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true },
  strings: [
    strSpec('"').multiline().prefix(["b", "c"]).escape(esc.backslash("hex2", "uBrace")),
    strSpec('"').multiline().escape(esc.backslash("hex2", "uBrace")),
  ],
  numberSuffix: p.choice(
    "usize",
    "isize",
    p.seq(p.char(cs.of("iu")), p.choice("128", "64", "32", "16", "8")),
    p.seq("f", p.choice("64", "32")),
  ),
});
