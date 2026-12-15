import { charLiteral, codeLang, cs, esc, hexFloat, interp, lit, p, rule, sigilIdent, strSpec } from "../dsl/index.ts";

const jlEsc = esc.backslash("hex2", "u4", "u8", "oct3");

export default codeLang({
  name: "julia",
  aliases: ["jl"],
  group: "scripting",
  extensions: ["jl"],
  afterDot: "noSpace",
  rules: [
    hexFloat({ sep: "_" }),
    // Float32 exponent literals (`1f-5`, `2.5f0`)
    rule(
      p
        .seq(
          p.span(cs.digit, { min: 1 }),
          p.opt(p.seq(".", p.span(cs.digit))),
          "f",
          p.opt(p.char(cs.of("+-"))),
          p.span(cs.digit, { min: 1 }),
          p.notLook(p.char(cs.identCont)),
        )
        .emit("num"),
      { prevNot: cs.identCont },
    ),
    // Mutating function/ident names ending with `!` (not `!=`), e.g. `push!(xs, 1)`
    rule(
      p.seq(
        p.seq(p.char(cs.identStart), p.span(cs.identCont), "!").emit("func"),
        p.look(p.seq(p.span(cs.ws), "(")),
      ),
      { prevNot: cs.identCont },
    ),
    rule(
      p.seq(
        p.seq(p.char(cs.identStart), p.span(cs.identCont), "!").emit("var"),
        p.notLook("="),
      ),
      { prevNot: cs.identCont },
    ),
    // Character literal ('a', '\n') without swallowing matrix transpose A'
    charLiteral({ prevNot: cs.identCont.union(")]}"), escape: esc.backslash("hex2", "u4", "u8", "oct3") }),
    lit(["<:", ">:"], "oper"),
    // Symbol (:foo)
    sigilIdent(":", { prevNot: cs.identCont.union(":"), emit: "const" }),
    lit("'", "oper"),
  ],
  words: {
    keywords:
      "abstract baremodule begin break catch const continue do else elseif end export finally for function global if import in isa let local macro module mutable outer primitive quote return struct try type using where while",
    types:
      "Any Bool Char Float16 Float32 Float64 Int Int8 Int16 Int32 Int64 Int128 UInt UInt8 UInt16 UInt32 UInt64 UInt128 BigInt BigFloat Complex Rational String SubString Symbol Regex Vector Matrix Array Dict Set Tuple NamedTuple Pair Nothing Missing Number Real Integer AbstractFloat AbstractString AbstractArray Union Type Function Module",
    constants: "true false nothing missing NaN Inf im pi",
    typeAfter: "struct module abstract primitive type",
    camelType: true,
  },
  comments: { line: "#", block: ["#=", "=#"], nested: true },
  strings: [
    strSpec('"').withTriple().multiline().prefix(["raw", "r", "b", "v"]).escape(esc.skip),
    strSpec('"').withTriple().multiline().escape(jlEsc).interp(interp.dollar("$(")),
    strSpec("`").withTriple().multiline().escape(jlEsc).interp(interp.dollar("$(")),
  ],
  sigils: { prefixes: "@" },
});
