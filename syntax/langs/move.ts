import {
  bracketAttr,
  codeLang,
  cs,
  esc,
  lit,
  p,
  rule,
  sigilIdent,
  strSpec,
} from "../dsl/index.ts";

export default codeLang({
  name: "move",
  group: "app",
  extensions: ["move"],
  dotLeadingNumber: false,
  rules: (g, ctx) => [
    bracketAttr(g, ctx, ["#[", "#!["]),
    rule(
      p.seq("@", p.litFold("0x"), p.span(cs.hex.union("_"), { min: 1 })).emit("num"),
    ),
    sigilIdent("@", { emit: "const" }),
    lit("::", "punct"),
  ],
  words: {
    keywords:
      "abort acquires as break const continue copy drop else entry enum friend fun has if in key let loop match module move mut native package phantom public return script spec store struct use while",
    types: "bool u8 u16 u32 u64 u128 u256 address signer vector String Option",
    constants: "true false",
    typeAfter: "struct enum module as",
    typePathSep: "::",
    typeModifiers: "mut phantom",
    typePrefixRules: [lit("&", "oper")],
    funcAfter: "fun",
    paramTypes: "colon-return",
    varAfter: "let const",
    varModifiers: "mut",
    varTyped: true,
    camelType: true,
    genericCall: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    strSpec('"').prefix("x"),
    strSpec('"').prefix("b").escape(esc.backslash("hex2")),
    strSpec('"').escape(esc.backslash("hex2", "u4", "uBrace")),
  ],
  numberSuffix: p.seq("u", p.choice("256", "128", "64", "32", "16", "8")),
});
