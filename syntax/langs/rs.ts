import {
  bracketAttr,
  charLiteral,
  codeLang,
  cs,
  esc,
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

export default codeLang({
  name: "rs",
  aliases: ["rust"],
  group: "systems",
  extensions: ["rs"],
  afterDotKeywords: "await",
  dotLeadingNumber: false,
  rules: (g, ctx) => [
    bracketAttr(g, ctx, ["#[", "#!["]),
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
    rule(p.seq(p.lit("::").emit("punct"), p.lit("<").emit("oper")), {
      trans: g.push(ctx.typeParams!),
    }),
  ],
  words: {
    keywords:
      "as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while yield",
    softKeywords: "union",
    types:
      "bool char f32 f64 i8 i16 i32 i64 i128 isize str u8 u16 u32 u64 u128 usize Box Option Result String Vec Cow Arc Rc",
    constants: "true false None Some Ok Err",
    typeAfter: "struct enum union trait type impl dyn as",
    typeAfterArrow: true,
    typeModifiers: "mut const dyn impl",
    typePrefixRules: [lit(["&", "*"], "oper"), rsLifetime],
    typeParamRules: [...rsCharLits, rsLifetime],
    funcAfter: "fn",
    paramTypes: "colon",
    varAfter: "const",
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
