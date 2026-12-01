import { codeLang, cPreproc, cs, lit, p, rule } from "../dsl/index.ts";

export default codeLang({
  name: "cs",
  aliases: ["csharp", "c#"],
  group: "clike",
  extensions: ["cs"],
  rules: (g, ctx) => {
    const interpExpr2 = g.mode("interpExpr2").skipSpaces();
    const interpNested2 = g.mode("interpNested2").skipSpaces();
    ctx.inheritRoot(interpExpr2, [
      lit("{", "punct", { trans: g.push(interpNested2) }),
      lit("}}", "kwd", { trans: g.pop() }),
      lit("}", "punct", { trans: g.pop() }),
    ]);
    ctx.inheritRoot(interpNested2, [
      lit("{", "punct", { trans: g.push(interpNested2) }),
      lit("}", "punct", { trans: g.pop() }),
    ]);
    const csInterpRaw2 = g.interpString("csInterpRaw2", {
      close: '"""',
      multiline: true,
      exprOpener: "{{",
      exprMode: interpExpr2,
      escLits: ["{{{", "}}}"],
    });
    return [
      ...cPreproc(g, ctx),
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
      "abstract and as async await base break case catch checked class const continue default delegate do else enum event explicit extern finally fixed for foreach get goto if implicit in init interface internal is lock namespace new not operator or out override params private protected public readonly record ref required return sealed set sizeof stackalloc static struct switch this throw try typeof unchecked unsafe using var virtual volatile when where while yield",
    types:
      "bool byte char decimal double float int long nint nuint object sbyte short string uint ulong ushort void dynamic Task List Dictionary",
    constants: "true false null",
    typeAfter: "class struct interface enum record new as is",
    genericCall: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    { quote: '"', triple: true, prefix: "$", interp: "{", escLits: ["{{", "}}"] },
    {
      quote: '"',
      prefix: ["$@", "@$"],
      multiline: true,
      escape: "doubled",
      interp: "{",
      escLits: ["{{", "}}"],
    },
    { quote: '"', prefix: "$", escape: "backslash", interp: "{", escLits: ["{{", "}}"] },
    { quote: '"', prefix: "@", multiline: true, escape: "doubled" },
    { quote: '"', escape: "backslash" },
    { quote: "'", escape: "backslash" },
  ],
  numberSuffix: p.choice(
    "ul",
    "uL",
    "Ul",
    "UL",
    "lu",
    "lU",
    "Lu",
    "LU",
    p.char(cs.of("uUlLfFdDmM")),
  ),
});
