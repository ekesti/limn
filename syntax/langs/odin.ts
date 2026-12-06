import {
  charLiteral,
  codeLang,
  cs,
  esc,
  ident,
  lit,
  number,
  p,
  rule,
  sigilIdent,
  string,
  strSpec,
  words,
} from "../dsl/index.ts";

const odinEsc = esc.backslash("hex2", "u4", "u8", "oct3");

const ODIN_KEYWORDS =
  "asm auto_cast bit_field bit_set break case cast context continue defer distinct do dynamic else enum fallthrough for foreign if import in map matrix not_in or_break or_continue or_else or_return package proc return struct switch transmute union using when where size_of align_of offset_of type_of type_info_of";

const ODIN_TYPES =
  "any b8 b16 b32 b64 bool byte complex32 complex64 complex128 cstring f16 f16be f16le f32 f32be f32le f64 f64be f64le i8 i16 i16be i16le i32 i32be i32le i64 i64be i64le i128 i128be i128le int quaternion64 quaternion128 quaternion256 rawptr rune string typeid u8 u16 u16be u16le u32 u32be u32le u64 u64be u64le u128 u128be u128le uint uintptr";

const ODIN_CONSTS = "true false nil";

const odinAttrTable = words({ const: ODIN_CONSTS });

export default codeLang({
  name: "odin",
  group: "systems",
  extensions: ["odin"],
  afterDot: "noSpace",
  dotLeadingNumber: false,
  rules: (g, ctx) => {
    const odinAttr = g.mode("odinAttr");
    odinAttr
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        lit(")", "punct", { trans: g.pop() }),
        lit("(", "punct", { trans: g.push(odinAttr) }),
        string('"', { escape: odinEsc }),
        number(),
        ident({ table: odinAttrTable, fallback: "var" }),
        lit(",", "punct"),
        lit(["=", "!", "|", "&"], "oper"),
      );

    return [
      // Directives (`#partial`, `#packed`, `#align`, `#force_inline`, `#soa`, `#caller_location`)
      sigilIdent("#", { emit: "kwd" }),
      // Attributes (`@(private="file")`, `@(require_results)`, `@private`)
      rule(p.seq(p.lit("@").emit("var"), p.lit("(").emit("punct")), {
        trans: g.push(odinAttr),
      }),
      sigilIdent("@", { emit: "var" }),
      // Polymorphic parameters (`$T`, `$$N`)
      rule(p.seq("$$", p.char(cs.identStart), p.span(cs.identCont)).emit("var")),
      sigilIdent("$", { emit: "var" }),
      // Procedure declarations (`name :: proc(...) -> Ret`, `name :: proc "c" (...)`)
      rule(
        p.seq(
          p.seq(p.char(cs.identStart), p.span(cs.identCont)).emit("func"),
          p.span(cs.ws),
          p.lit("::").emit("oper"),
          p.span(cs.ws),
          p.lit("proc").emit("kwd"),
          p.opt(
            p.seq(
              p.span(cs.ws, { min: 1 }),
              p.seq('"', p.span(cs.not('"\n')), '"').emit("str"),
            ),
          ),
          p.span(cs.ws),
          p.lit("(").emit("punct"),
        ),
        { prevNot: cs.identCont, trans: g.push(ctx.fnParams!) },
      ),
      // Anonymous procedures (`proc(x: Item) -> Ret`)
      rule(
        p.seq(
          p.lit("proc").emit("kwd"),
          p.opt(
            p.seq(
              p.span(cs.ws, { min: 1 }),
              p.seq('"', p.span(cs.not('"\n')), '"').emit("str"),
            ),
          ),
          p.span(cs.ws),
          p.lit("(").emit("punct"),
        ),
        { prevNot: cs.identCont, trans: g.push(ctx.fnParams!) },
      ),
      charLiteral({ escape: odinEsc }),
      // Exact hexadecimal floats (`0h3f80_0000`) and decimal/dozenal prefixed ints (`0d42`, `0z1a`)
      rule(
        p
          .seq(
            "0",
            p.char(cs.of("hHdDzZ")),
            p.span(cs.hex.union("_"), { min: 1 }),
            p.notLook(p.char(cs.identCont)),
          )
          .emit("num"),
        { prevNot: cs.identCont },
      ),
      lit(["---", "::", ":=", "..=", "..<"], "oper"),
    ];
  },
  words: {
    keywords: ODIN_KEYWORDS,
    types: ODIN_TYPES,
    constants: ODIN_CONSTS,
    typeAfterArrow: true,
    typePathSep: ".",
    typeBracketPrefix: true,
    typePrefixRules: [lit(["^"], "oper"), sigilIdent("$", { emit: "var" })],
    paramTypes: "colon",
    checks: [
      {
        when: "onFallback",
        match: p.seq(
          "::",
          p.span(cs.ws),
          p.choice("struct", "union", "enum", "bit_set", "bit_field", "distinct"),
          p.notLook(p.char(cs.identCont)),
        ),
        emit: "type",
      },
    ],
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true },
  strings: [
    strSpec("`").withTriple().multiline(),
    strSpec('"').withTriple().escape(odinEsc),
  ],
  numberSuffix: p.char(cs.of("ijk")),
});
