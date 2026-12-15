import {
  blockComment,
  bracketAttr,
  charLiteral,
  CODE_OPER,
  codeLang,
  cs,
  esc,
  ident,
  identRule,
  lineComment,
  lit,
  number,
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
const rsWhereKwd = words({ kwd: "where" });
const rsForKwd = words({ kwd: "for" });
const rsNumSuffix = p.choice(
  "usize",
  "isize",
  p.seq(p.char(cs.of("iu")), p.choice("128", "64", "32", "16", "8")),
  p.seq("f", p.choice("64", "32")),
);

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
    const rsEnumTail = g.mode("rsEnumTail");
    const rsEnumBody = g.mode("rsEnumBody");
    const rsEnumDiscrim = g.mode("rsEnumDiscrim");
    const rsTupleFields = g.mode("rsTupleFields");
    const rsBracketType = g.mode("rsBracketType");
    const rsWhere = g.mode("rsWhere");
    const rsImplFor = g.mode("rsImplFor");
    const rsComments = [
      lineComment("//"),
      blockComment("/*", "*/", { nested: true }),
    ] as const;

    rsTupleFields
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        ...rsComments,
        rsAttr,
        lit(")", "punct", { trans: g.pop() }),
        lit("(", "punct", { trans: g.push(rsTupleFields) }),
        lit("<", "oper", { trans: g.push(ctx.typeParams!) }),
        ...rsCharLits,
        rsLifetime,
        number({ suffix: rsNumSuffix }),
        rule(rsRawIdentPat.emit("type")),
        identRule({ table: ctx.table, fallback: "type" }).toRule(),
        lit(["[", "]", ",", ";", ":"], "punct"),
        lit(CODE_OPER, "oper"),
      );

    rsBracketType
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        ...rsComments,
        lit("]", "punct", { trans: g.pop() }),
        lit("[", "punct", { trans: g.push(rsBracketType) }),
        lit("(", "punct", { trans: g.push(rsTupleFields) }),
        lit("<", "oper", { trans: g.push(ctx.typeParams!) }),
        ...rsCharLits,
        rsLifetime,
        number({ suffix: rsNumSuffix }),
        rule(rsRawIdentPat.emit("type")),
        identRule({ table: ctx.table, fallback: "type" }).toRule(),
        lit([",", ";", ":"], "punct"),
        lit(CODE_OPER, "oper"),
      );

    rsWhere
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        ...rsComments,
        lit("<", "oper", { trans: g.push(ctx.typeParams!) }),
        lit("(", "punct", { trans: g.push(rsTupleFields) }),
        lit("[", "punct", { trans: g.push(rsBracketType) }),
        lit("->", "oper"),
        lit([":", ","], "punct"),
        lit(["+", "&", "*", "?", "!", "~"], "oper"),
        ...rsCharLits,
        rsLifetime,
        number({ suffix: rsNumSuffix }),
        rule(rsRawIdentPat.emit("type")),
        identRule({ table: ctx.table, fallback: "type" }).toRule(),
      );

    rsImplFor
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        ...rsComments,
        ident({ table: rsForKwd, requireTableHit: true, trans: g.to(ctx.typeExpect!) }),
      );

    rsStructBody
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        ...rsComments,
        rsAttr,
        lit("}", "punct", { trans: g.pop() }),
        lit(",", "punct"),
        lit("::", "punct"),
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
        lit("(", "punct", { trans: g.push(rsTupleFields) }),
        ident({ table: rsWhereKwd, requireTableHit: true, trans: g.push(rsWhere) }),
        lit(";", "punct", { trans: g.pop() }),
      );

    rsEnumDiscrim
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        ...rsComments,
        lit(",", "punct", { trans: g.pop() }),
        ...rsCharLits,
        number({ suffix: rsNumSuffix }),
        rule(rsRawIdentPat.emit("var")),
        identRule({ table: ctx.table, camelType: true, callParen: true, fallback: "var" }).toRule(),
        lit(["(", ")", "[", "]", ":"], "punct"),
        lit(CODE_OPER, "oper"),
      );

    rsEnumBody
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        ...rsComments,
        rsAttr,
        lit("}", "punct", { trans: g.pop() }),
        lit(",", "punct"),
        lit("{", "punct", { trans: g.push(rsStructBody) }),
        lit("(", "punct", { trans: g.push(rsTupleFields) }),
        lit("=", "oper", { trans: g.push(rsEnumDiscrim) }),
        rule(rsRawIdentPat.emit("type")),
        identRule({ table: ctx.table, fallback: "type" }).toRule(),
      );

    rsEnumTail
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        ...rsComments,
        lit("<", "oper", { trans: g.push(ctx.typeParams!) }),
        lit("{", "punct", { trans: g.to(rsEnumBody) }),
        ident({ table: rsWhereKwd, requireTableHit: true, trans: g.push(rsWhere) }),
        lit(";", "punct", { trans: g.pop() }),
      );

    const rsStructHead = g.expect(
      "rsStructHead",
      ...rsComments,
      rule(rsRawIdentPat.emit("type"), { trans: g.to(rsStructTail) }),
      rule(rsIdentPat.emit("type"), { trans: g.to(rsStructTail) }),
    );

    const rsEnumHead = g.expect(
      "rsEnumHead",
      ...rsComments,
      rule(rsRawIdentPat.emit("type"), { trans: g.to(rsEnumTail) }),
      rule(rsIdentPat.emit("type"), { trans: g.to(rsEnumTail) }),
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
      // `struct Row { value: Foo }` / `struct Tuple(pub T);`
      rule(p.seq(p.lit("struct").emit("kwd"), p.notLook(p.char(cs.identCont))), {
        prevNot: cs.identCont,
        trans: g.push(rsStructHead),
      }),
      // `enum Error { Worker(JoinError), InvalidPath, Named { a: u8 } }`
      rule(p.seq(p.lit("enum").emit("kwd"), p.notLook(p.char(cs.identCont))), {
        prevNot: cs.identCont,
        trans: g.push(rsEnumHead),
      }),
      // `impl<T> Display for Error<T>`
      rule(p.seq(p.lit("impl").emit("kwd"), p.notLook(p.char(cs.identCont))), {
        prevNot: cs.identCont,
        trans: g.push(ctx.typeExpect!, { returnTo: rsImplFor }),
      }),
      // `where T: Clone + Send`
      rule(p.seq(p.lit("where").emit("kwd"), p.notLook(p.char(cs.identCont))), {
        prevNot: cs.identCont,
        trans: g.push(rsWhere),
      }),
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
    typeAfter: "union trait dyn as",
    typeAliasAfter: "type",
    typeAfterArrow: true,
    typePathSep: "::",
    typeGroupOpen: ["(", "["],
    typeModifiers: "mut const dyn impl",
    typePrefixRules: [lit(["&", "*", "!"], "oper"), rsLifetime],
    typeParamRules: [...rsCharLits, rsLifetime],
    funcAfter: "fn",
    paramTypes: "colon",
    varAfter: "const let static",
    varTyped: true,
    varModifiers: "mut ref",
    rawIdent: p.seq("r#", p.char(cs.identStart), p.span(cs.identCont)),
    camelType: true,
    genericCall: "<>",
    checks: (baseTable) => [
      {
        when: "beforeTable",
        skipTable: baseTable,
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
  numberSuffix: rsNumSuffix,
});
