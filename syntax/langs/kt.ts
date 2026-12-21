import {
  BACKTICK_IDENT,
  blockComment,
  codeLang,
  cs,
  esc,
  ident,
  interp,
  lineComment,
  lit,
  p,
  rule,
  sigilIdent,
  strSpec,
} from "../dsl/index.ts";

const ktEsc = esc.backslash("u4");

export default codeLang({
  name: "kt",
  aliases: ["kotlin", "kts"],
  group: "app",
  extensions: ["kt", "kts"],
  rules: (g, ctx) => {
    const ktInterp2Rules = [sigilIdent("$$", { emit: "var" })] as const;
    const ktInterp3Rules = [sigilIdent("$$$", { emit: "var" })] as const;
    const ktRaw2 = g.interpString("ktRaw2", {
      close: '"""',
      multiline: true,
      exprOpener: "$${",
      exprMode: ctx.interpExpr!,
      extraRules: ktInterp2Rules,
    });
    const ktRaw3 = g.interpString("ktRaw3", {
      close: '"""',
      multiline: true,
      exprOpener: "$$${",
      exprMode: ctx.interpExpr!,
      extraRules: ktInterp3Rules,
    });
    const ktDbl2 = g.interpString("ktDbl2", {
      close: '"',
      escape: ktEsc,
      exprOpener: "$${",
      exprMode: ctx.interpExpr!,
      extraRules: ktInterp2Rules,
    });
    // Function & extension-function head (`fun slugify(...)`, `fun String.slugify(x: Arg): Ret`)
    const ktFunHead = g.expect(
      "ktFunHead",
      lineComment("//"),
      ...(ctx.docComment ? [ctx.docComment] : []),
      blockComment("/*", "*/", { nested: true }),
      rule(
        p.seq(
          p.seq(p.char(cs.upper), p.span(cs.identCont)).emit("type"),
          p.lit(".").emit("punct"),
          p.choice(BACKTICK_IDENT, p.seq(p.char(cs.identStart), p.span(cs.identCont))).emit("func"),
        ),
        { trans: g.to(ctx.funcAfterName!) },
      ),
      rule(BACKTICK_IDENT.emit("func"), { trans: g.to(ctx.funcAfterName!) }),
      ident({ fallback: "func", trans: g.to(ctx.funcAfterName!) }),
    );
    ctx.onWord("fun", g.push(ktFunHead));

    return [
      // Kotlin 2.1 multi-dollar string interpolation ($$"""...""", $$"...", $$$"""...""")
      rule(p.seq(p.span(cs.of("$"), { min: 4 }), '"""', p.until('"""', { consumeClose: true })).emit("str")),
      lit('$$$"""', "str", { trans: g.push(ktRaw3) }),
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
    typeAfter: "class interface object enum as is",
    typeAliasAfter: "typealias",
    typePathSep: ".",
    typeModifiers: "reified suspend in out crossinline noinline vararg",
    funcAfter: "fun",
    paramTypes: "colon-return",
    varAfter: "val var",
    varTyped: true,
    rawIdent: BACKTICK_IDENT,
    camelType: true,
    genericCall: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true, doc: "doc-javadoc" },
  strings: [
    strSpec('"').triple().interp(interp.dollar()),
    strSpec('"').escape(esc.backslash("u4")).interp(interp.dollar()),
    strSpec("'").escape(esc.backslash("u4")),
  ],
  numberSuffix: p.choice("uL", "UL", "u", "U", "L", "f", "F"),
  sigils: { prefixes: "@" },
});
