import { codeLang, cs, p, rule, string } from "../dsl/index.ts";

export default codeLang({
  name: "swift",
  group: "clike",
  extensions: ["swift"],
  rules: [
    // Backtick-escaped identifiers (`class`, `default`)
    string("`", { emit: "plain" }),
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
    typeAfter: "class struct enum protocol extension typealias as is",
    typeAfterArrow: true,
    funcAfter: "func",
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
