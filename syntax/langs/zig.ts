import { codeLang, cs, esc, hexFloat, lineSpan, lit, p, rule, sigilIdent, strSpec } from "../dsl/index.ts";

export default codeLang({
  name: "zig",
  group: "systems",
  extensions: ["zig"],
  dotLeadingNumber: false,
  rules: [
    lineSpan("\\\\", "str"),
    sigilIdent("@", { emit: "func" }),
    hexFloat({ sep: "_" }),
    // Arbitrary-bit-width integer types (`u24`, `i7`, `u1`, etc.)
    rule(
      p.seq(p.char(cs.of("iu")), p.span(cs.digit, { min: 1 }), p.notLook(p.char(cs.identCont))).emit("type"),
      { prevNot: cs.identCont },
    ),
    // Error-union return type (`!Response`)
    rule(
      p.seq(p.lit("!").emit("oper"), p.seq(p.char(cs.upper), p.span(cs.identCont)).emit("type")),
      { prevIn: cs.ws.union(")") },
    ),
  ],
  words: {
    keywords:
      "addrspace align allowzero and anyframe anytype asm async await break callconv catch comptime const continue defer else enum errdefer error export extern fn for if inline linksection noalias noinline nosuspend or orelse packed pub resume return struct suspend switch test threadlocal try union unreachable usingnamespace var volatile while",
    types:
      "bool comptime_float comptime_int f16 f32 f64 f80 f128 i8 i16 i32 i64 i128 isize noreturn type u8 u16 u32 u64 u128 usize void anyerror",
    constants: "true false null undefined",
    typeModifiers: "const allowzero volatile align anytype",
    typePathSep: ".",
    typeBracketPrefix: true,
    typePrefixRules: [
      lit(["*", "?", "!"], "oper"),
    ],
    funcAfter: "fn",
    paramTypes: "colon-bare-return",
    varAfter: "const var",
    varTyped: true,
    camelType: true,
    rawIdent: p.seq(
      '@"',
      p.repeat(p.choice(p.span(cs.not('"\\\n'), { min: 1 }), p.seq("\\", p.char(cs.not("\n"))))),
      '"',
    ),
  },
  comments: { line: "//" },
  strings: [strSpec('"', "'").escape(esc.backslash("hex2", "uBrace"))],
});
