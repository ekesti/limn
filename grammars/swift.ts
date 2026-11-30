import { codeLang, type LangSpec } from "../tools/compiler/dsl/index.ts";

const swiftLang: LangSpec = codeLang({
  name: "swift",
  group: "clike",
  extensions: ["swift"],
  keywords:
    "actor any as associatedtype async await break case catch class continue default defer do else enum extension fallthrough fileprivate final for func guard if import in init inout internal is isolated lazy let mutating nonisolated nonmutating open operator optional override private protocol public repeat required rethrows return self Self some static struct subscript super switch throw throws try typealias unowned var weak where while",
  types:
    "Any AnyObject Bool Character Double Float Int Int8 Int16 Int32 Int64 UInt String Void Array Dictionary Set Optional Result Never",
  constants: "true false nil",
  typeAfterKeywords: "class struct enum protocol extension typealias as is",
  lineComments: ["//"],
  blockComment: ["/*", "*/"],
  nestedBlockComments: true,
  quotes: "\"'",
  tripleQuotes: '"',
  stringEscapes: true,
  interpolation: { kind: "backslashParen", quotes: "\"'" },
  typeAfterArrow: true,
  prefixIdent: { prefixes: "@" },
});

export default swiftLang;
