import { esc, codeLang, cPreproc, cs, interpExprPair, lit, p, rule } from "../dsl/index.ts";

export default codeLang({
  name: "cs",
  aliases: ["csharp", "c#"],
  group: "app",
  extensions: ["cs"],
  rules: (g, ctx) => {
    const interp2 = interpExprPair(g, {
      name: "interpExpr2",
      nestedName: "interpNested2",
      open: "{",
      close: "}",
      outerClose: "}}",
      formatSpec: true,
    });
    ctx.inheritRoot(interp2.outer, { beforePunct: interp2.outerPrefix });
    ctx.inheritRoot(interp2.nested, { beforePunct: interp2.nestedPrefix });
    const csInterpRaw2 = g.interpString("csInterpRaw2", {
      close: '"""',
      multiline: true,
      exprOpener: "{{",
      exprMode: interp2.outer,
      escLits: ["{{{", "}}}"],
    });
    return [
      ...cPreproc(g, ctx, {
        textDirectives: ["error", "warning", "region", "endregion"],
        textPragmas: [],
        lineContinuation: false,
      }),
      // Multi-dollar raw strings ($$$"""...""", $$"""...{{x}}...""")
      rule(
        p
          .delimited({
            open: p.seq(p.span(cs.of("$"), { min: 3 }), '"'),
            capture: p.span(cs.of('"'), { min: 2 }),
            closePre: '"',
          })
          .emit("str"),
      ),
      lit('$$"""', "str", { trans: g.push(csInterpRaw2) }),
      rule(
        p
          .delimited({ open: '"', capture: p.span(cs.of('"'), { min: 2 }), closePre: '"' })
          .emit("str"),
      ),
    ];
  },
  words: {
    keywords:
      "abstract as base break case catch checked class const continue default delegate do else enum event explicit extern finally fixed for foreach goto if implicit in interface internal is lock namespace new operator out override params private protected public readonly ref return sealed sizeof stackalloc static struct switch this throw try typeof unchecked unsafe using virtual volatile while",
    softKeywords:
      "and async await get init not or partial record required set var when where yield",
    softKeywordKeepBefore: ";<>([",
    types:
      "bool byte char decimal double float int long nint nuint object sbyte short string uint ulong ushort void dynamic Task List Dictionary",
    constants: "true false null",
    typeAfter: "class struct interface enum record new as is",
    varAfter: "var",
    rawIdent: p.seq("@", p.char(cs.identStart), p.span(cs.identCont)),
    genericCall: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    { quote: '"', triple: true, prefix: "$", interp: { open: "{", formatSpec: true }, escLits: ["{{", "}}"] },
    {
      quote: '"',
      prefix: ["$@", "@$"],
      multiline: true,
      escape: esc.doubled,
      interp: { open: "{", formatSpec: true },
      escLits: ["{{", "}}"],
    },
    { quote: '"', prefix: "$", escape: esc.backslash("hex2", "u4", "u8", "oct3"), interp: { open: "{", formatSpec: true }, escLits: ["{{", "}}"] },
    { quote: '"', prefix: "@", multiline: true, escape: esc.doubled },
    { quote: '"', escape: esc.backslash("hex2", "u4", "u8", "oct3") },
    { quote: "'", escape: esc.backslash("hex2", "u4", "u8", "oct3") },
  ],
  numberSuffix: p.choice(
    p.litFold("ul"),
    p.litFold("lu"),
    p.char(cs.of("uUlLfFdDmM")),
  ),
});
