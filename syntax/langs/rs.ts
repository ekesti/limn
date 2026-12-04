import {
  esc,
  bracketAttr,
  charLiteral,
  codeLang,
  cs,
  lit,
  p,
  rule,
  sigilIdent,
  words,
} from "../dsl/index.ts";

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
    // Rust raw identifier (r#type, r#match) handled via words.rawIdent across root/fn/type/afterDot.
    charLiteral({ prefix: "b", escape: esc.backslash("hex2") }),
    charLiteral({ escape: esc.backslash("hex2", "uBrace") }),
    sigilIdent("'", { table: words({ kwd: "static" }), emit: "type" }),
    lit("'", "punct"),
    lit("@", "oper"),
  ],
  words: {
    keywords:
      "as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while yield",
    softKeywords: "union",
    types:
      "bool char f32 f64 i8 i16 i32 i64 i128 isize str u8 u16 u32 u64 u128 usize Box Option Result String Vec Cow Arc Rc",
    constants: "true false None Some Ok Err",
    typeAfter: "struct enum union trait type impl",
    typeAfterArrow: true,
    funcAfter: "fn",
    rawIdent: p.seq("r#", p.char(cs.identStart), p.span(cs.identCont)),
    genericCall: "<>",
    checks: [
      {
        when: "onFallback",
        match: p.seq("!", p.choice(p.atLimit(), p.look(p.char(cs.of("([{ \t\r\n"))))),
        emit: "func",
        consume: true,
      },
    ],
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true },
  strings: [
    { quote: '"', prefix: ["b", "c"], multiline: true, escape: esc.backslash("hex2", "uBrace") },
    { quote: '"', multiline: true, escape: esc.backslash("hex2", "uBrace") },
  ],
  numberSuffix: p.choice(
    "usize",
    "isize",
    p.seq(p.char(cs.of("iu")), p.choice("128", "64", "32", "16", "8")),
    p.seq("f", p.choice("64", "32")),
  ),
});
