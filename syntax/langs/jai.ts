import {
  codeLang,
  cs,
  esc,
  heredoc,
  lit,
  p,
  rule,
  sigilIdent,
  strSpec,
} from "../dsl/index.ts";

const jaiEsc = esc.backslash("hex2", "u4", "u8");

export default codeLang({
  name: "jai",
  group: "systems",
  extensions: ["jai"],
  afterDot: "noSpace",
  rules: (g, ctx) => [
    heredoc()
      .open("#string", { kind: "kwd" })
      .space(
        p.seq(
          p.repeat(p.seq(",", p.span(cs.identCont, { min: 1 }))).emit("kwd"),
          p.span(cs.ws, { min: 1 }),
        ),
      )
      .delim((cap) => cap(p.span(cs.identCont, { min: 1, max: 32 })))
      .restOfLine(p.span(cs.not("\n")))
      .strip("ws")
      .allowTrail()
      .toRule(),
    sigilIdent("#", { emit: "kwd" }),
    sigilIdent("$", { emit: "var" }),
    // Procedure signature: `process :: (x: Item) -> Result`
    rule(
      p.seq(
        p.seq(p.char(cs.identStart), p.span(cs.identCont)).emit("func"),
        p.span(cs.ws),
        p.lit("::").emit("oper"),
        p.span(cs.ws),
        p.lit("(").emit("punct"),
      ),
      { prevNot: cs.identCont, trans: g.push(ctx.fnParams!) },
    ),
    lit(["---", "::", ":="], "oper"),
    // Jai hexadecimal float literals: 0h3f800000
    rule(
      p.seq("0", p.char(cs.of("hH")), p.span(cs.hex.union("_"), { min: 1 })).emit("num"),
      { prevNot: cs.identCont },
    ),
  ],
  words: {
    keywords:
      "if ifx then else case for while break continue remove return defer using cast xx struct union enum enum_flags inline no_inline push_context operator size_of type_of type_info initializer_of code_of is_constant context it it_index interface soa aos",
    types:
      "void bool int s8 s16 s32 s64 u8 u16 u32 u64 float float32 float64 string Any Type Code Source_Code_Location Context Allocator",
    constants: "true false null",
    typeAfter: "struct union enum enum_flags interface",
    typeAfterArrow: true,
    paramTypes: "colon",
    checks: [
      {
        when: "onFallback",
        match: p.seq("::", p.span(cs.ws), "("),
        emit: "func",
      },
      {
        when: "onFallback",
        match: p.seq(
          "::",
          p.span(cs.ws),
          p.choice("struct", "enum_flags", "enum", "union", "interface"),
          p.notLook(p.char(cs.identCont)),
        ),
        emit: "type",
      },
    ],
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true },
  strings: [strSpec('"').escape(jaiEsc)],
});
