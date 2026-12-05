import { codeLang, cs, esc, hexFloat, lit, p, rule, strSpec } from "../dsl/index.ts";

export default codeLang({
  name: "go",
  aliases: ["golang"],
  group: "systems",
  extensions: ["go"],
  rules: (g, ctx) => {
    const typeGroupLine = g.mode("typeGroupLine");
    const typeGroup = g.mode("typeGroup");
    const typeGroupBrace = g.mode("typeGroupBrace");
    ctx.inheritRoot(typeGroupBrace, {
      prefix: [
        lit("{", "punct", { trans: g.push(typeGroupBrace) }),
        lit("}", "punct", { trans: g.pop() }),
      ],
    });
    typeGroupLine
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.toReconsume(typeGroup))
      .rules(
        lit(")", "punct", { trans: g.pop() }),
        rule(p.seq("//", p.span(cs.not("\n"))).emit("cmnt")),
        rule(p.seq("/*", p.until("*/", { consumeClose: true })).emit("cmnt")),
        rule(p.seq(p.char(cs.identStart), p.span(cs.identCont)).emit("type"), {
          trans: g.to(typeGroup),
        }),
      );
    typeGroup.onNewline(g.to(typeGroupLine));
    ctx.inheritRoot(typeGroup, {
      prefix: [
        lit(")", "punct", { trans: g.pop() }),
        lit("{", "punct", { trans: g.push(typeGroupBrace) }),
      ],
    });
    return [
      rule(
        p.seq(p.lit("type").emit("kwd"), p.span(cs.ws), p.lit("(").emit("punct")),
        { prevNot: cs.identCont, trans: g.push(typeGroupLine) },
      ),
      lit(":=", "oper"),
      hexFloat({ sep: "_", suffix: "i" }),
    ];
  },
  words: {
    keywords:
      "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var",
    types:
      "any bool byte comparable complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr",
    constants: "true false nil iota",
    typeAfter: "type",
    typeModifiers: "chan",
    typePrefixRules: [lit("*", "oper")],
    funcAfter: "func",
    varAfter: "var",
    genericCall: "[]",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    strSpec('"', "'").escape(esc.backslash("hex2", "u4", "u8", "oct3")),
    strSpec("`").multiline(),
  ],
  numberSuffix: "i",
});
