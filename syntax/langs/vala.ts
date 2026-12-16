import {
  charLiteral,
  codeLang,
  cs,
  cStyleDeclTypes,
  esc,
  identRule,
  interp,
  lit,
  p,
  rule,
  strSpec,
} from "../dsl/index.ts";

const valaEsc = esc.backslash("hex2", "u4", "oct3");
const valaIdentPat = p.seq(p.char(cs.identStart), p.span(cs.identCont));

export default codeLang({
  name: "vala",
  aliases: ["vapi"],
  group: "app",
  extensions: ["vala", "vapi"],
  rules: (g, ctx) => {
    const valaTypeColon = g.expect(
      "valaTypeColon",
      lit("<", "oper", { trans: g.push(ctx.typeParams!) }),
      lit(":", "punct", { trans: g.to(ctx.typeListExpect!) }),
    );
    const valaTypeDecl = g.expect(
      "valaTypeDecl",
      identRule({ fallback: "type" }).trans(g.to(valaTypeColon)).toRule(),
    );

    // Line-leading attributes (`[CCode (cname = "...")]`, `[GtkTemplate (ui = "...")]`, `[GtkChild]`).
    const valaAttr = g.delimPair({
      name: "valaAttr",
      nestedName: "valaAttrNested",
      open: "[",
      close: "]",
    });
    ctx.inheritRoot(valaAttr.outer, { beforePunct: valaAttr.outerPrefix });
    ctx.inheritRoot(valaAttr.nested, { beforePunct: valaAttr.nestedPrefix });

    ctx.onWord(["class", "struct", "interface"], g.push(valaTypeDecl));
    cStyleDeclTypes(g, ctx, {
      nullable: true,
      arrays: true,
      nonDeclNext: ["as", "is", "in", "owned", "unowned", "weak"],
      genericNonDeclNext: ["as", "is", "in"],
      mode: "onFallback",
    });

    return [
      // Preprocessor directives (`#if`, `#elif`, `#else`, `#endif`)
      rule(
        p
          .seq("#", p.span(cs.ws), p.choice("if", "elif", "else", "endif"), p.notLook(p.char(cs.identCont)))
          .emit("kwd"),
        { atLineStart: true },
      ),
      rule(
        p.seq(
          p.lit("[").emit("punct"),
          p.span(cs.ws),
          valaIdentPat.emit("var"),
          p.look(p.seq(p.span(cs.ws), p.choice("(", "]", ","))),
        ),
        { atLineStart: true, trans: g.push(valaAttr.outer) },
      ),
      charLiteral({ escape: valaEsc }),
    ];
  },
  words: {
    keywords:
      "abstract as async base break case catch class const construct continue default delegate delete do dynamic else ensures enum errordomain extern finally for foreach if in inline interface internal is lock namespace new out override owned params private protected public ref requires return sealed signal sizeof static struct switch this throw throws try typeof unowned using var virtual volatile weak while with yield",
    softKeywords: "get set",
    softKeywordKeepBefore: ";{",
    types:
      "bool char double float int int8 int16 int32 int64 long short size_t ssize_t string uchar uint uint8 uint16 uint32 uint64 ulong unichar ushort void",
    constants: "true false null",
    typeAfter: "enum errordomain new as is owned unowned weak",
    typeListAfter: "throws",
    typePathSep: ".",
    typeModifiers: "owned unowned weak",
    varAfter: "var",
    rawIdent: p.seq("@", p.char(cs.identStart), p.span(cs.identCont)),
    genericCall: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    strSpec('"').withTriple().prefix("@").escape(valaEsc).interp(interp.dollar("$(")).escLits("$$"),
    strSpec('"').triple(),
    strSpec('"').escape(valaEsc),
  ],
  numberSuffix: p.choice(
    p.litFold("ull"),
    p.litFold("llu"),
    p.litFold("ul"),
    p.litFold("lu"),
    p.litFold("ll"),
    p.char(cs.of("uUlLfFdD")),
  ),
});
