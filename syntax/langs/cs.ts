import { codeLang, cs, lit, p, rule, string } from "../dsl/index.ts";

export default codeLang({
  name: "cs",
  aliases: ["csharp", "c#"],
  group: "clike",
  extensions: ["cs"],
  preproc: "c",
  interpExpr: "brace",
  extend: (g, { interpExpr }) => {
    const csInterp = g.interpString("csInterp", {
      close: '"',
      exprOpener: "{",
      exprMode: interpExpr,
      escLits: ["{{", "}}"],
      backslashEscapes: true,
    });
    const csInterpRaw = g.interpString("csInterpRaw", {
      close: '"',
      multiline: true,
      exprOpener: "{",
      exprMode: interpExpr,
      escLits: ['""', "{{", "}}"],
    });
    const csInterpRawTriple = g.interpString("csInterpRawTriple", {
      close: '"""',
      multiline: true,
      exprOpener: "{",
      exprMode: interpExpr,
      escLits: ["{{", "}}"],
    });
    return [
      lit('$"""', "str", { trans: g.push(csInterpRawTriple) }),
      rule(p.delimited({ open: '"', capture: p.span(cs.of('"'), { min: 2 }), closePre: '"' }).emit("str")),
      lit(['$@"', '@$"'], "str", { trans: g.push(csInterpRaw) }),
      lit('$"', "str", { trans: g.push(csInterp) }),
      string('"', { prefix: "@", multiline: true, escape: "doubled" }),
    ];
  },
  words: {
    keywords:
      "abstract as async await base break case catch checked class const continue default delegate do else enum event explicit extern finally fixed for foreach get goto if implicit in init interface internal is lock namespace new operator out override params private protected public readonly record ref required return sealed set sizeof stackalloc static struct switch this throw try typeof unchecked unsafe using var virtual volatile when where while yield",
    types:
      "bool byte char decimal double float int long nint nuint object sbyte short string uint ulong ushort void dynamic Task List Dictionary",
    constants: "true false null",
    typeAfter: "class struct interface enum record new as is",
    genericCall: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    { quote: '"', escape: "backslash" },
    { quote: "'", escape: "backslash" },
  ],
});
