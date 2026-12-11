import {
  BACKTICK_IDENT,
  codeLang,
  cs,
  esc,
  interp,
  p,
  rule,
  strSpec,
} from "../dsl/index.ts";

export default codeLang({
  name: "typespec",
  aliases: ["tsp"],
  group: "data",
  extensions: ["tsp"],
  rules: [
    rule(
      p
        .seq(p.choice("@@", "@"), p.ident(cs.identStart, cs.identCont))
        .emit("kwd"),
    ),
  ],
  words: {
    keywords:
      "alias dec else enum extends extern fn if import init interface is model namespace op return scalar typeof union using valueof void",
    types:
      "boolean bytes decimal decimal128 duration float float32 float64 int8 int16 int32 int64 integer numeric offsetDateTime plainDate plainTime safeint string uint8 uint16 uint32 uint64 unixTimestamp32 unknown url utcDateTime Array Record",
    constants: "true false null",
    typeAfter: "model enum union interface scalar extends is",
    typeAliasAfter: "alias",
    typeParams: "<>",
    typePathSep: ".",
    typeBinOps: ["|", "&"],
    funcAfter: "op fn dec",
    paramTypes: "colon-return",
    rawIdent: BACKTICK_IDENT,
    checks: [
      {
        when: "onFallback",
        match: p.seq(p.opt("?"), p.span(cs.ws), ":"),
        emit: "prop",
        noSpace: true,
      },
    ],
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    strSpec('"')
      .withTriple()
      .escape(esc.backslash("u4", "uBrace"))
      .interp(interp.expr("${")),
  ],
});
