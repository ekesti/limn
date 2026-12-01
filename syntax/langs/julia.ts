import { charLiteral, codeLang, cs, lit, sigilIdent, string } from "../dsl/index.ts";

const jlInterp = { kind: "dollarParen", bareDollarIdent: true } as const;

export default codeLang({
  name: "julia",
  aliases: ["jl"],
  group: "scripting",
  extensions: ["jl"],
  extraRules: [
    ...(["raw", "r", "b", "v"] as const).flatMap((pfx) => [
      string('"', { prefix: pfx, triple: true, multiline: true, escape: "none" }),
      string('"', { prefix: pfx, multiline: true, escape: "none" }),
    ]),
    // Character literal ('a', '\n') without swallowing matrix transpose A'
    charLiteral({ prevNot: cs.identCont.union(")]}") }),
    // Symbol (:foo)
    sigilIdent(":", { prevNot: cs.identCont.union(":"), emit: "const" }),
    lit("'", "oper"),
  ],
  words: {
    keywords:
      "abstract baremodule begin break catch const continue do else elseif end export finally for function global if import in isa let local macro module mutable outer primitive quote return struct try using where while",
    types:
      "Any Bool Char Float16 Float32 Float64 Int Int8 Int16 Int32 Int64 Int128 UInt UInt8 UInt16 UInt32 UInt64 UInt128 BigInt BigFloat Complex Rational String SubString Symbol Regex Vector Matrix Array Dict Set Tuple NamedTuple Pair Nothing Missing Number Real Integer AbstractFloat AbstractString AbstractArray Union Type Function Module",
    constants: "true false nothing missing NaN Inf im pi",
    cont: cs.identCont.union("!"),
    typeAfter: "struct module abstract primitive",
  },
  comments: { line: "#", block: ["#=", "=#"], nested: true },
  strings: [
    { quote: '"', triple: true, multiline: true, escape: "backslash", interp: jlInterp },
    { quote: '"', multiline: true, escape: "backslash", interp: jlInterp },
    { quote: "`", multiline: true, escape: "backslash" },
  ],
  sigils: { prefixes: "@" },
});
