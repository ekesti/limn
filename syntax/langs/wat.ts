import {
  blockComment,
  cs,
  defineLang,
  identRule,
  lineComment,
  lit,
  p,
  rule,
  words,
} from "../dsl/index.ts";

const WAT_KEYWORDS =
  "module func param result local global table memory type elem data start import export mut block loop if then else end br br_if br_table return call call_indirect return_call return_call_indirect select drop nop unreachable try try_table catch catch_all delegate throw throw_ref rethrow tag rec sub final field item offset declare shared assert_return assert_trap assert_invalid assert_malformed assert_unlinkable assert_exhaustion invoke register";

const WAT_TYPES =
  "i32 i64 f32 f64 v128 funcref externref anyref eqref i31ref structref arrayref nullref nullfuncref nullexternref exnref struct array i8 i16";

const watTable = words({
  kwd: WAT_KEYWORDS,
  type: WAT_TYPES,
  const: "null",
});

const WAT_ID_CONT = cs.not(cs.allWs, '()";,');
const WAT_QUOTED_ID = p.seq(
  "$",
  '"',
  p.repeat(
    p.choice(
      p.seq("\\", p.char(cs.not("\n"))),
      p.span(cs.not('"\\\n'), { min: 1 }),
    ),
  ),
  '"',
);
const WAT_HEX_DIGITS = cs.hex.union("_");
const WAT_DEC_DIGITS = cs.digit.union("_");

export default defineLang(
  {
    name: "wat",
    aliases: ["wast", "wasm"],
    group: "systems",
    extensions: ["wat", "wast"],
  },
  (g) => {
    const root = g.mode("root");
    const funcExpect = g.mode("funcExpect");
    const str = g.mode("str").defaultKind("str").onNewline(g.pop());

    str.rules(
      lit('"', "str", { trans: g.pop() }),
      rule(
        p
          .seq(
            "\\",
            p.choice(
              p.seq("u{", p.span(cs.hex, { min: 1 }), "}"),
              p.seq(p.char(cs.hex), p.char(cs.hex)),
              p.char(cs.not("\n")),
            ),
          )
          .emit("esc"),
      ),
    );

    const comments = [
      blockComment("(;", ";)", { nested: true }),
      lineComment(";;"),
    ] as const;

    funcExpect
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.toReconsume(root))
      .rules(
        ...comments,
        rule(WAT_QUOTED_ID.emit("func"), { trans: g.to(root) }),
        rule(p.seq("$", p.span(WAT_ID_CONT, { min: 1 })).emit("func"), {
          trans: g.to(root),
        }),
      );

    const numEnd = p.notLook(p.char(cs.identCont));
    const sign = p.opt(p.char(cs.of("+-")));

    root.skipSpaces().rules(
      ...comments,
      lit('"', "str", { trans: g.push(str) }),
      // `$"my func"` quoted identifiers and `$ident` variables, labels, types, globals, memories
      rule(WAT_QUOTED_ID.emit("var")),
      rule(p.seq("$", p.span(WAT_ID_CONT, { min: 1 })).emit("var")),
      // Memargs (`offset=16`, `align=4`)
      rule(
        p.seq(p.choice("offset", "align").emit("prop"), p.lit("=").emit("oper")),
        { prevNot: cs.identCont },
      ),
      // Special float literals (`inf`, `+inf`, `-inf`, `nan`, `-nan`, `nan:0x200000`)
      rule(
        p
          .seq(
            sign,
            p.choice(
              "inf",
              p.seq(
                "nan",
                p.opt(p.seq(":", "0x", p.char(cs.hex), p.span(WAT_HEX_DIGITS))),
              ),
            ),
            numEnd,
          )
          .emit("num"),
        { prevNot: cs.identCont.union("$") },
      ),
      // Hexadecimal integers and hex floats (`0x1_ff`, `-0x1.8p+3`)
      rule(
        p
          .seq(
            sign,
            "0x",
            p.char(cs.hex),
            p.span(WAT_HEX_DIGITS),
            p.opt(p.seq(".", p.span(WAT_HEX_DIGITS))),
            p.opt(p.seq(p.char(cs.of("pP")), sign, p.char(cs.digit), p.span(WAT_DEC_DIGITS))),
            numEnd,
          )
          .emit("num"),
        { prevNot: cs.identCont.union("$") },
      ),
      // Decimal integers and floats (`42`, `-1`, `3.14_15`, `1e-5`)
      rule(
        p
          .seq(
            sign,
            p.char(cs.digit),
            p.span(WAT_DEC_DIGITS),
            p.opt(p.seq(".", p.span(WAT_DEC_DIGITS))),
            p.opt(p.seq(p.char(cs.of("eE")), sign, p.char(cs.digit), p.span(WAT_DEC_DIGITS))),
            numEnd,
          )
          .emit("num"),
        { prevNot: cs.identCont.union("$") },
      ),
      // Dotted opcodes (`i32.add`, `local.get`, `memory.grow`, `f64.convert_i32_s`, `i32.atomic.load`)
      rule(
        p
          .seq(
            p.char(cs.identStart),
            p.span(cs.identCont),
            p.repeat(p.seq(".", p.char(cs.identStart), p.span(cs.identCont)), 1),
          )
          .emit("kwd"),
        { prevNot: cs.identCont.union(".$") },
      ),
      identRule({ table: watTable })
        .onWords(["func", "call"], g.to(funcExpect))
        .toRule(),
      lit(["(", ")"], "punct"),
      lit("=", "oper"),
    );
  },
);
