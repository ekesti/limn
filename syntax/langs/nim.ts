import {
  BACKTICK_IDENT,
  blockComment,
  charLiteral,
  codeLang,
  CODE_OPER,
  cs,
  esc,
  ident,
  interp,
  lit,
  number,
  p,
  rule,
  string,
  strSpec,
} from "../dsl/index.ts";

const nimEsc = esc.backslash("hex2", "u4", "uBrace");
const nimNumSuffix = p.seq(
  p.opt("'"),
  p.choice(
    p.seq(p.char(cs.of("iIuU")), p.opt(p.choice("64", "32", "16", "8"))),
    p.seq(p.char(cs.of("fFdD")), p.opt(p.choice("128", "64", "32"))),
  ),
);

const NIM_KEYWORDS =
  "addr and as asm bind block break case cast concept const continue converter defer discard distinct div do elif else end enum except export finally for from func if import in include interface is isnot iterator let macro method mixin mod not notin object of or out proc ptr raise ref return shl shr static template try tuple type using var when while xor yield";

const NIM_TYPES =
  "int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 float float32 float64 bool char string cstring seq array openArray varargs set range pointer void auto any untyped typed Natural Positive Ordinal byte BiggestInt BiggestFloat Rune RootObj RootRef Exception Defect ValueError IOError KeyError IndexDefect RangeDefect Option Result Table";

const NIM_CONSTS = "true false nil Inf NegInf NaN";

export default codeLang({
  name: "nim",
  group: "systems",
  extensions: ["nim", "nims", "nimble"],
  afterDot: "noSpace",
  dotLeadingNumber: false,
  rules: (g, ctx) => {
    const nimPragma = g.mode("nimPragma");
    nimPragma
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        lit(".}", "punct", { trans: g.pop() }),
        string('"', { escape: nimEsc }),
        number({ suffix: nimNumSuffix }),
        ident({ table: ctx.table, fallback: "var" }),
        lit(["(", ")", "[", "]", "{", "}", ",", ":", "."], "punct"),
        lit(CODE_OPER, "oper"),
      );

    const nimRawStr = g.mode("nimRawStr").defaultKind("str").onNewline(g.pop());
    nimRawStr.rules(
      lit('""', "esc"),
      lit('"', "str", { trans: g.pop() }),
    );
    const nimRawTriple = g.mode("nimRawTriple").defaultKind("str");
    nimRawTriple.rules(
      rule(p.seq('"""', p.notLook('"')).emit("str"), { trans: g.pop() }),
    );

    const identPat = p.seq(p.char(cs.identStart), p.span(cs.identCont));
    const notFmtStr = p.notLook(p.seq("fmt", '"'));

    return [
      // Nested doc block comments (`##[ ... ]##`) before `#` line comments
      blockComment("##[", "]##", { nested: true }),
      // Pragmas (`{.inline, raises: [].}`)
      lit("{.", "punct", { trans: g.push(nimPragma) }),
      // Raw strings (`r"..."`, `R"..."`, `r"""..."""`, `R"""..."""`)
      rule(p.seq(p.char(cs.of("rR")), '"""').emit("str"), {
        prevNot: cs.identCont,
        trans: g.push(nimRawTriple),
      }),
      rule(p.seq(p.char(cs.of("rR")), '"').emit("str"), {
        prevNot: cs.identCont,
        trans: g.push(nimRawStr),
      }),
      // Generalized raw strings (`cstring"C:\"`, `re"\d+"`, `sql"""..."""`), excluding `fmt`
      rule(
        p.seq(notFmtStr, identPat.classify(ctx.table, "func"), p.lit('"""').emit("str")),
        { prevNot: cs.identCont, trans: g.push(nimRawTriple) },
      ),
      rule(
        p.seq(notFmtStr, identPat.classify(ctx.table, "func"), p.lit('"').emit("str")),
        { prevNot: cs.identCont, trans: g.push(nimRawStr) },
      ),
      // Exported routine declarations (`proc greet*[T](a: Item): Result`)
      rule(
        p.seq(
          p
            .choice("proc", "func", "method", "iterator", "template", "macro", "converter")
            .emit("kwd"),
          p.span(cs.ws, { min: 1 }),
          p.choice(BACKTICK_IDENT, identPat).emit("func"),
          p.lit("*").emit("oper"),
        ),
        { prevNot: cs.identCont, trans: g.push(ctx.funcAfterName!) },
      ),
      charLiteral({ escape: nimEsc }),
      lit(["..<", "..^"], "oper"),
    ];
  },
  words: {
    keywords: NIM_KEYWORDS,
    types: NIM_TYPES,
    constants: NIM_CONSTS,
    funcAfter: "proc func method iterator template macro converter",
    varAfter: "var let const",
    varTyped: true,
    typeParams: "[]",
    genericCall: "[]",
    paramTypes: "colon-return",
    typePathSep: ".",
    typeModifiers: "var ref ptr distinct static",
    rawIdent: BACKTICK_IDENT,
  },
  comments: { line: "#", block: ["#[", "]#"], nested: true },
  strings: [
    strSpec('"').triple().prefix("fmt").interp(interp.format()).escLits("{{", "}}"),
    strSpec('"').prefix("fmt").escape(esc.doubled).interp(interp.format()).escLits("{{", "}}"),
    strSpec('"').triple(),
    strSpec('"').escape(nimEsc),
  ],
  numberSuffix: nimNumSuffix,
});
