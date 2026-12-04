import { BACKTICK_IDENT, codeLang, cs, esc, interp, lit, p, rule, sigilIdent, strSpec } from "../dsl/index.ts";

const ktEsc = esc.backslash("u4");

export default codeLang({
  name: "kt",
  aliases: ["kotlin", "kts"],
  group: "app",
  extensions: ["kt", "kts"],
  rules: (g, ctx) => {
    const ktInterp2Rules = [sigilIdent("$$", { emit: "var" })] as const;
    const ktRaw2 = g.interpString("ktRaw2", {
      close: '"""',
      multiline: true,
      exprOpener: "$${",
      exprMode: ctx.interpExpr!,
      extraRules: ktInterp2Rules,
    });
    const ktDbl2 = g.interpString("ktDbl2", {
      close: '"',
      escape: ktEsc,
      exprOpener: "$${",
      exprMode: ctx.interpExpr!,
      extraRules: ktInterp2Rules,
    });
    return [
      // Kotlin 2.1 multi-dollar string interpolation ($$"""...""", $$"...", $$$"""...""")
      rule(p.seq(p.span(cs.of("$"), { min: 3 }), '"""', p.until('"""', { consumeClose: true })).emit("str")),
      lit('$$"""', "str", { trans: g.push(ktRaw2) }),
      lit('$$"', "str", { trans: g.push(ktDbl2) }),
    ];
  },
  words: {
    keywords:
      "abstract as break catch class continue do else finally for fun if in interface is object package return super this throw try typealias val var when while",
    softKeywords:
      "actual annotation by companion const constructor crossinline data delegate dynamic enum expect external final get import infix init inline inner internal lateinit noinline open operator out override private protected public reified sealed set suspend tailrec vararg where",
    softKeywordKeepBefore: "(",
    types:
      "Any Boolean Byte Char Double Float Int Long Nothing Number Short String Unit Array List MutableList Map MutableMap Set Pair Result",
    constants: "true false null",
    typeAfter: "class interface object enum typealias as is",
    typeModifiers: "reified suspend in out crossinline noinline vararg",
    funcAfter: "fun",
    paramTypes: "colon-return",
    varAfter: "val var",
    rawIdent: BACKTICK_IDENT,
    genericCall: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true },
  strings: [
    strSpec('"').triple().interp(interp.dollar()),
    strSpec('"').escape(esc.backslash("u4")).interp(interp.dollar()),
    strSpec("'").escape(esc.backslash("u4")),
  ],
  numberSuffix: p.choice("uL", "UL", "u", "U", "L", "f", "F"),
  sigils: { prefixes: "@" },
});
