import { codeLang, cPreproc, cs, p, rule } from "../dsl/index.ts";

export default codeLang({
  name: "cs",
  aliases: ["csharp", "c#"],
  group: "clike",
  extensions: ["cs"],
  rules: (g, ctx) => [
    ...cPreproc(g, ctx),
    rule(
      p
        .delimited({ open: '"', capture: p.span(cs.of('"'), { min: 2 }), closePre: '"' })
        .emit("str"),
    ),
  ],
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
});
