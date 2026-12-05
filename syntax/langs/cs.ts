import { codeLang, cPreproc, cs, esc, interp, p, rule, strSpec } from "../dsl/index.ts";

const csEsc = esc.backslash("hex2", "u4", "u8", "oct3");
const csInterp = strSpec('"').interp(interp.format()).escLits("{{", "}}");

export default codeLang({
  name: "cs",
  aliases: ["csharp", "c#"],
  group: "app",
  extensions: ["cs"],
  rules: (g, ctx) => [
    ...cPreproc(g, ctx, {
      textDirectives: ["error", "warning", "region", "endregion"],
      textPragmas: [],
      lineContinuation: false,
    }),
    // Raw string literals ($""""..."""", $$$"""...""", and """...""")
    rule(
      p
        .delimited({
          open: p.seq(p.span(cs.of("$"), { min: 1 }), '"'),
          capture: p.span(cs.of('"'), { min: 3 }),
          closePre: '"',
        })
        .emit("str"),
    ),
    rule(
      p
        .delimited({
          open: p.seq(p.span(cs.of("$"), { min: 3 }), '"'),
          capture: p.span(cs.of('"'), { min: 2 }),
          closePre: '"',
        })
        .emit("str"),
    ),
    rule(
      p
        .delimited({ open: '"', capture: p.span(cs.of('"'), { min: 2 }), closePre: '"' })
        .emit("str"),
    ),
  ],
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
    strSpec('"').triple().prefix("$$").interp(interp.format({ braces: 2 })).escLits("{{{{", "}}}}"),
    csInterp.triple().prefix("$"),
    csInterp.prefix(["$@", "@$"]).multiline().escape(esc.doubled),
    csInterp.prefix("$").escape(csEsc),
    strSpec('"').prefix("@").multiline().escape(esc.doubled),
    strSpec('"', "'").escape(csEsc),
  ],
  numberSuffix: p.choice(
    p.litFold("ul"),
    p.litFold("lu"),
    p.char(cs.of("uUlLfFdDmM")),
  ),
});
