import { esc, charLiteral, codeLang, cs, hexFloat, lit, sigilIdent } from "../dsl/index.ts";

const jlInterp = { open: "$(", bareDollar: true } as const;

export default codeLang({
  name: "julia",
  aliases: ["jl"],
  group: "scripting",
  extensions: ["jl"],
  afterDot: "noSpace",
  rules: [
    hexFloat({ sep: "_" }),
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
    cont: cs.identCont.union("!"),
    typeAfter: "struct module abstract primitive type",
  },
  comments: { line: "#", block: ["#=", "=#"], nested: true },
  strings: [
    { quote: '"', prefix: ["raw", "r", "b", "v"], triple: true, multiline: true, escape: esc.skip },
    { quote: '"', prefix: ["raw", "r", "b", "v"], multiline: true, escape: esc.skip },
    { quote: '"', triple: true, multiline: true, escape: esc.backslash("hex2", "u4", "u8", "oct3"), interp: jlInterp },
    { quote: '"', multiline: true, escape: esc.backslash("hex2", "u4", "u8", "oct3"), interp: jlInterp },
    { quote: "`", multiline: true, escape: esc.backslash("hex2", "u4", "u8", "oct3") },
  ],
  sigils: { prefixes: "@" },
});
