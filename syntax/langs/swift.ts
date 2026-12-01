import { BACKTICK_IDENT, codeLang, cs, hexFloat, p, rule, sigil } from "../dsl/index.ts";

export default codeLang({
  name: "swift",
  group: "app",
  extensions: ["swift"],
  dotLeadingNumber: false,
  rules: [
    hexFloat({ sep: "_" }),
    // Shorthand closure arguments ($0, $1) and projected properties ($foo)
    sigil("$", { start: cs.identCont, cont: cs.identCont, emit: "var" }),
    // Swift extended raw string delimiters (#"""..."""#, #"..."#)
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
  ],
  words: {
    keywords:
      "actor any as associatedtype async await break case catch class continue default defer do else enum extension fallthrough fileprivate final for func guard if import in init inout internal is isolated lazy let mutating nonisolated nonmutating open operator optional override private protocol public repeat required rethrows return self Self some static struct subscript super switch throw throws try typealias unowned var weak where while",
    types:
      "Any AnyObject Bool Character Double Float Int Int8 Int16 Int32 Int64 UInt String Void Array Dictionary Set Optional Result Never",
    constants: "true false nil",
    typeAfter: "actor class struct enum protocol extension typealias as is",
    typeAfterArrow: true,
    funcAfter: "func",
    rawIdent: BACKTICK_IDENT,
    genericCall: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true },
  strings: [
    { quote: '"', triple: true, escape: "backslash", interp: "\\(" },
    { quote: '"', escape: "backslash", interp: "\\(" },
    { quote: "'", escape: "backslash", interp: "\\(" },
  ],
  sigils: { prefixes: "@" },
});
