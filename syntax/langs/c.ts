import { codeLang, cPreproc, cs, esc, identRule, lit, p, rule, sepNumber, strSpec, words } from "../dsl/index.ts";

const cEsc = esc.backslash("hex2", "u4", "u8", "oct3");
const C_KEYWORDS =
  "alignas alignof auto break case const constexpr continue default do else enum extern for goto if inline register restrict return sizeof static static_assert struct switch thread_local typedef typeof typeof_unqual union volatile while _Alignas _Alignof _Atomic _Complex _Generic _Imaginary _Noreturn _Static_assert _Thread_local";
const C_TYPES =
  "bool _Bool char double float int long short signed unsigned void size_t ssize_t ptrdiff_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t FILE";
const C_CONSTS = "true false NULL nullptr";
const cTable = words({ kwd: C_KEYWORDS, type: C_TYPES, const: C_CONSTS });
const cIdentPat = p.seq(p.char(cs.identStart), p.span(cs.identCont));

export default codeLang({
  name: "c",
  aliases: ["h"],
  group: "systems",
  extensions: ["c", "h"],
  rules: (g, ctx) => {
    const cComments = [
      rule(p.seq("//", p.span(cs.not("\n"))).emit("cmnt")),
      rule(p.seq("/*", p.until("*/", { consumeClose: true })).emit("cmnt")),
    ] as const;
    const cStructBody = g.mode("cStructBody");
    const cStructBrace = g
      .mode("cStructBrace")
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(...cComments, lit("{", "punct", { trans: g.to(cStructBody) }));
    const cStructHead = g
      .mode("cStructHead")
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        ...cComments,
        lit("{", "punct", { trans: g.to(cStructBody) }),
        rule(cIdentPat.emit("type"), { trans: g.to(cStructBrace) }),
      );
    const cTypedefHead = g
      .mode("cTypedefHead")
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        ...cComments,
        rule(p.seq(p.choice("struct", "union").emit("kwd"), p.notLook(p.char(cs.identCont))), {
          trans: g.to(cStructHead),
        }),
        identRule({ table: cTable, fallback: "type" })
          .onWords(
            ["const", "volatile", "unsigned", "signed", "short", "long", "enum", "restrict", "_Atomic"],
            g.stay(),
          )
          .trans(g.pop())
          .toRule(),
      );

    cStructBody
      .skipSpaces()
      .onNewline(g.stay())
      .rules(
        ...cComments,
        lit("}", "punct", { trans: g.pop() }),
        lit("{", "punct", { trans: g.push(cStructBody) }),
        sepNumber({ sep: "'", suffix: "uUlLfF" }),
        lit(["*", "+", "-", "/", "&", "|", "^", "~", "<<", ">>", "="], "oper"),
        lit(["(", ")", "[", "]", ",", ";", ":"], "punct"),
        rule(p.seq(cIdentPat.emit("prop"), p.look(p.seq(p.span(cs.ws), p.choice(";", "[", ":", ",")))), {
          prevIn: cs.allWs.union("*,") ,
        }),
        identRule({ table: cTable, fallback: "var" })
          .onWords(["struct", "union"], g.push(cStructHead))
          .toRule(),
      );

    return [
      ...cPreproc(g, ctx),
      rule(p.seq(p.choice("struct", "union").emit("kwd"), p.notLook(p.char(cs.identCont))), {
        prevNot: cs.identCont,
        trans: g.push(cStructHead),
      }),
      rule(p.seq(p.lit("typedef").emit("kwd"), p.notLook(p.char(cs.identCont))), {
        prevNot: cs.identCont,
        trans: g.push(cTypedefHead),
      }),
      lit("->", "oper", { trans: g.push(ctx.afterDot!) }),
      sepNumber({ sep: "'", suffix: "uUlLfF" }),
    ];
  },
  words: {
    keywords: C_KEYWORDS,
    types: C_TYPES,
    constants: C_CONSTS,
    typeAfter: "enum",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    strSpec('"', "'").prefix(["u8", "u", "U", "L"]).escape(cEsc),
    strSpec('"', "'").escape(cEsc),
  ],
  numberSuffix: p.span(cs.of("uUlLfF"), { min: 1 }),
});
