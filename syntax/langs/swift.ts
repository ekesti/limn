import { BACKTICK_IDENT, codeLang, cs, esc, hexFloat, interp, p, rule, sigil, strSpec } from "../dsl/index.ts";

const swiftInterp = strSpec().escape(esc.backslash("uBrace")).interp(interp.expr("\\("));

export default codeLang({
  name: "swift",
  group: "app",
  extensions: ["swift"],
  dotLeadingNumber: false,
  rules: [
    hexFloat({ sep: "_" }),
    // Shorthand closure arguments ($0, $1) and projected properties ($foo)
    sigil("$", { start: cs.identCont, cont: cs.identCont, emit: "var" }),
    // Swift extended raw string delimiters (#"""..."""#, #"..."#) and extended regex literals (#/.../#)
    rule(
      p
        .delimited({
          capture: p.span(cs.of("#"), { min: 1 }),
          openAfter: '"""',
          closePre: '"""',
        })
        .emit("str"),
    ),
    rule(
      p
        .delimited({
          capture: p.span(cs.of("#"), { min: 1 }),
          openAfter: '"',
          closePre: '"',
        })
        .emit("str"),
    ),
    rule(
      p
        .delimited({
          capture: p.span(cs.of("#"), { min: 1 }),
          openAfter: "/",
          closePre: "/",
        })
        .emit("str"),
    ),
  ],
  words: {
    keywords:
      "as associatedtype break case catch class continue default defer do else enum extension fallthrough fileprivate for func guard if import in init inout internal is let operator private protocol public repeat rethrows return self Self static struct subscript super switch throw throws try typealias var where while",
    softKeywords:
      "actor any async await final isolated lazy mutating nonisolated nonmutating open optional override required some unowned weak",
    softKeywordKeepBefore: "(",
    types:
      "Any AnyObject Bool Character Double Float Int Int8 Int16 Int32 Int64 UInt String Void Array Dictionary Set Optional Result Never",
    constants: "true false nil",
    typeAfter: "actor class struct enum protocol extension typealias as is",
    typeAfterArrow: true,
    typeModifiers: "inout any some",
    funcAfter: "func",
    paramTypes: "colon",
    varAfter: "let var",
    rawIdent: BACKTICK_IDENT,
    genericCall: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true },
  strings: [
    swiftInterp.quotes('"').withTriple(),
    swiftInterp.quotes("'"),
  ],
  sigils: { prefixes: "@" },
});
