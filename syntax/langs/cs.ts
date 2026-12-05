import { codeLang, cPreproc, cs, cStyleDeclTypes, esc, identRule, interp, lit, p, rule, strSpec, words } from "../dsl/index.ts";

const csEsc = esc.backslash("hex2", "u4", "u8", "oct3");
const csInterp = strSpec('"').interp(interp.format()).escLits("{{", "}}");
const csIdentPat = p.seq(p.char(cs.identStart), p.span(cs.identCont));
const csDecl = cStyleDeclTypes({
  nullable: true,
  arrays: true,
  nonDeclNext: [
    "as",
    "is",
    "into",
    "in",
    "and",
    "orderby",
    "or",
    "not",
    "when",
    "where",
    "from",
    "select",
    "group",
    "join",
    "equals",
    "by",
    "let",
  ],
  genericNonDeclNext: ["as", "is", "in", "when", "where"],
});

export default codeLang({
  name: "cs",
  aliases: ["csharp", "c#"],
  group: "app",
  extensions: ["cs"],
  rules: (g, ctx) => {
    const csTypeColon = g.expect(
      "csTypeColon",
      lit("<", "oper", { trans: g.push(ctx.typeParams!) }),
      lit(":", "punct", { trans: g.to(ctx.typeListExpect!) }),
    );
    const csTypeDecl = g.expect(
      "csTypeDecl",
      identRule({ table: words({ kwd: "class struct" }), fallback: "type" })
        .onWords(["class", "struct"], g.stay())
        .trans(g.to(csTypeColon))
        .toRule(),
    );
    return [
      ...cPreproc(g, ctx, {
        textDirectives: ["error", "warning", "region", "endregion"],
        textPragmas: [],
        lineContinuation: false,
      }),
      rule(
        p.seq(p.choice("class", "struct", "interface").emit("kwd"), p.notLook(p.char(cs.identCont))),
        { prevNot: cs.identCont, trans: g.push(csTypeDecl) },
      ),
      rule(
        p.seq(p.lit("record").emit("kwd"), p.look(p.seq(p.span(cs.ws, { min: 1 }), p.char(cs.identStart)))),
        { prevNot: cs.identCont, trans: g.push(csTypeDecl) },
      ),
      rule(
        p.seq(
          csIdentPat.emit("prop"),
          p.look(
            p.seq(
              p.span(cs.ws),
              "{",
              p.span(cs.allWs),
              p.choice("get", "set", "init", "private", "protected", "internal"),
              p.notLook(p.char(cs.identCont)),
            ),
          ),
        ),
        { prevNot: cs.identCont },
      ),
      csDecl.genericRule(g, ctx),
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
    typeAfter: "enum new as is",
    typeListAfter: "where",
    typePathSep: ".",
    varAfter: "var",
    rawIdent: p.seq("@", p.char(cs.identStart), p.span(cs.identCont)),
    genericCall: "<>",
    checks: [csDecl.check],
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
