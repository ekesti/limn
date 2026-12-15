import {
  bracketAttr,
  codeLang,
  cs,
  esc,
  lit,
  p,
  rule,
  strSpec,
} from "../dsl/index.ts";

export default codeLang({
  name: "cairo",
  group: "app",
  extensions: ["cairo"],
  dotLeadingNumber: false,
  rules: (g, ctx) => [
    bracketAttr(g, ctx, ["#["]),
    rule(p.seq(p.lit("::").emit("punct"), p.lit("<").emit("oper")), {
      trans: g.push(ctx.typeParams!),
    }),
    lit("::", "punct"),
    lit("=>", "oper"),
  ],
  words: {
    keywords:
      "as break const continue else enum extern fn for if impl in let loop match mod mut nopanic of pub ref return self Self struct trait type unsafe use where while",
    types:
      "bool felt252 i8 i16 i32 i64 i128 u8 u16 u32 u64 u128 u256 usize ByteArray ContractAddress ClassHash StorageAddress Array Span Option Result Box Snapshot",
    constants: "true false",
    typeAfter: "struct enum trait impl of as",
    typeAliasAfter: "type",
    typeAfterArrow: true,
    typePathSep: "::",
    typeGroupOpen: ["(", "["],
    typeModifiers: "mut ref",
    typePrefixRules: [lit(["@", "*"], "oper")],
    funcAfter: "fn",
    paramTypes: "colon",
    varAfter: "let const",
    varModifiers: "mut ref",
    varTyped: true,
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
  comments: { line: "//" },
  strings: [strSpec('"', "'").escape(esc.backslash("hex2", "u4", "uBrace"))],
  numberSuffix: p.seq(
    p.opt("_"),
    p.choice(
      "felt252",
      "usize",
      p.seq(p.char(cs.of("iu")), p.choice("256", "128", "64", "32", "16", "8")),
    ),
  ),
});
