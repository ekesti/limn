import { BACKTICK_IDENT, codeLang, cs, esc, hexFloat, interp, lit, p, rule, sigil, strSpec } from "../dsl/index.ts";

const swiftInterp = strSpec().escape(esc.backslash("uBrace")).interp(interp.expr("\\("));

export default codeLang({
  name: "swift",
  group: "app",
  extensions: ["swift"],
  dotLeadingNumber: false,
  rules: (g, ctx) => {
    const extStr1 = g.interpString("swiftExtStr1", {
      close: '"#',
      exprOpener: "\\#(",
      exprMode: ctx.interpExpr!,
      extraRules: [rule(p.seq("\\#", p.char(cs.not("(\n"))).emit("esc"))],
    });
    const extRaw1 = g.interpString("swiftExtRaw1", {
      close: '"""#',
      multiline: true,
      exprOpener: "\\#(",
      exprMode: ctx.interpExpr!,
      extraRules: [rule(p.seq("\\#", p.char(cs.not("(\n"))).emit("esc"))],
    });
    return [
      hexFloat({ sep: "_" }),
      // Shorthand closure arguments ($0, $1) and projected properties ($foo)
      sigil("$", { start: cs.identCont, cont: cs.identCont, emit: "var" }),
      // Swift 5.7+ bare regex literals (`/^WARN\b/`): SE-0354 forbids leading/trailing space around `/`.
      rule(
        p.seq(
          p.lit("/").emit("punct"),
          p.notLook(p.char(cs.of("/* \t\n"))),
          p
            .repeat(
              p.choice(
                p.span(cs.not("/[\\\n"), { min: 1 }),
                p.seq("\\", p.char(cs.not("\n"))),
                p.seq(
                  "[",
                  p.repeat(
                    p.choice(
                      p.span(cs.not("]\\\n"), { min: 1 }),
                      p.seq("\\", p.char(cs.not("\n"))),
                    ),
                  ),
                  "]",
                ),
              ),
              1,
            )
            .embed("regex", "str"),
          p.lit("/").emit("punct"),
        ),
        { prevIn: cs.allWs.union("=(,:[{!;") },
      ),
      // Single-# extended strings with `\#(...)` interpolation (`#"""..."""#`, `#"..."#`)
      lit('#"""', "str", { trans: g.push(extRaw1) }),
      lit('#"', "str", { trans: g.push(extStr1) }),
      // Multi-# extended raw string delimiters (##"""..."""##, ##"..."##) and extended regex literals (#/.../#)
      rule(
        p
          .delimited({
            capture: p.span(cs.of("#"), { min: 2 }),
            openAfter: '"""',
            closePre: '"""',
          })
          .emit("str"),
      ),
      rule(
        p
          .delimited({
            capture: p.span(cs.of("#"), { min: 2 }),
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
    ];
  },
  words: {
    keywords:
      "as associatedtype break case catch class continue default defer do else enum extension fallthrough fileprivate for func guard if import in init inout internal is let operator private protocol public repeat rethrows return self Self static struct subscript super switch throw throws try typealias var where while",
    softKeywords:
      "actor any async await final isolated lazy mutating nonisolated nonmutating open optional override required some unowned weak",
    softKeywordKeepBefore: "(",
    types:
      "Any AnyObject Bool Character Double Float Int Int8 Int16 Int32 Int64 UInt String Void Array Dictionary Set Optional Result Never",
    constants: "true false nil",
    typeAfter: "actor class struct enum protocol extension as is",
    typeAliasAfter: "typealias",
    typeAfterArrow: true,
    typePathSep: ".",
    typeGroupOpen: ["(", "["],
    typeModifiers: "inout any some",
    funcAfter: "func",
    paramTypes: "colon",
    varAfter: "let var",
    varTyped: true,
    rawIdent: BACKTICK_IDENT,
    camelType: true,
    genericCall: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true },
  strings: [
    swiftInterp.quotes('"').withTriple(),
    swiftInterp.quotes("'"),
  ],
  sigils: { prefixes: "@" },
});
