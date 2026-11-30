import { codeLang, cs, lit, p, rule, sigilIdent } from "../dsl/index.ts";

export default codeLang({
  name: "julia",
  aliases: ["jl"],
  group: "scripting",
  extensions: ["jl"],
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
    { quote: '"', triple: true, multiline: true, escape: "backslash" },
    { quote: '"', multiline: true, escape: "backslash" },
    { quote: "`", multiline: true, escape: "backslash" },
  ],
  sigils: { prefixes: "@" },
  extraRules: [
    // Character literal ('a', '\n') without swallowing matrix transpose A'
    rule(
      p.choice(
        p.seq(p.lit("'").emit("str"), p.look("\\"), p.escape().emit("esc"), p.lit("'").emit("str")),
        p.seq("'", p.notLook(p.char(cs.of("'\n\\"))), p.anyUtf8(), "'").emit("str"),
      ),
      { prevNot: cs.identCont.union(")]}") },
    ),
    // Symbol (:foo)
    sigilIdent(":", { prevNot: cs.identCont.union(":"), emit: "const" }),
    lit("'", "oper"),
  ],
});
