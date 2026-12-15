import {
  BACKTICK_IDENT,
  type CharSet,
  charLiteral,
  codeLang,
  cs,
  esc,
  interp,
  lit,
  p,
  rule,
  sigil,
  strSpec,
} from "../dsl/index.ts";

const cjEsc = esc.backslash("uBrace");

const CJ_KEYWORDS =
  "as break case catch class const continue do else enum extend finally for foreign from func if import in init inout interface is let macro main match mut operator package prop quote return spawn static struct super synchronized this throw try type unsafe var where while";

const CJ_TYPES =
  "Bool Float16 Float32 Float64 Int8 Int16 Int32 Int64 IntNative Nothing Rune This UInt8 UInt16 UInt32 UInt64 UIntNative Unit VArray";

const CJ_CONSTS = "true false";

/** Digit run with `_` separators allowed anywhere after the first digit (`1_000`, `0xFF_FF`). */
const cjDigits = (set: CharSet) => p.seq(p.char(set), p.span(set.union("_")));

const cjIntSuffix = p.choice("i64", "i32", "i16", "i8", "u64", "u32", "u16", "u8");
const cjFloatSuffix = p.choice("f64", "f32", "f16");

const cjNumber = rule(
  p
    .seq(
      p.choice(
        // Hexadecimal integers and floats (`0x1F`, `0x1.8p+3`)
        p.seq(
          p.litFold("0x"),
          cjDigits(cs.hex),
          p.opt(p.seq(".", p.span(cs.hex.union("_")))),
          p.opt(
            p.seq(p.char(cs.of("pP")), p.opt(p.char(cs.of("+-"))), cjDigits(cs.digit)),
          ),
        ),
        p.seq(p.litFold("0o"), cjDigits(cs.range("0", "7"))),
        p.seq(p.litFold("0b"), cjDigits(cs.of("01"))),
        // Decimal integers and floats (`42`, `1_000`, `3.14`, `1e10`, `.5`)
        p.seq(
          p.choice(
            p.seq(
              cjDigits(cs.digit),
              p.opt(
                p.choice(
                  p.seq(".", cjDigits(cs.digit)),
                  p.seq(
                    ".",
                    p.look(
                      p.seq(
                        p.char(cs.of("eE")),
                        p.opt(p.char(cs.of("+-"))),
                        p.char(cs.digit),
                      ),
                    ),
                  ),
                ),
              ),
            ),
            p.seq(".", cjDigits(cs.digit)),
          ),
          p.opt(
            p.seq(p.char(cs.of("eE")), p.opt(p.char(cs.of("+-"))), cjDigits(cs.digit)),
          ),
        ),
      ),
      p.opt(p.choice(cjIntSuffix, cjFloatSuffix)),
      p.notLook(p.char(cs.identCont)),
    )
    .emit("num"),
  { prevNot: cs.identCont },
);

export default codeLang({
  name: "cangjie",
  aliases: ["cj"],
  group: "app",
  extensions: ["cj"],
  dotLeadingNumber: false,
  rules: (g, ctx) => {
    const identPat = () => p.seq(p.char(cs.identStart), p.span(cs.identCont));
    const propColon = g.expect(
      "propColon",
      rule(p.seq(p.lit(":").emit("punct"), p.notLook(p.char(cs.of(":=")))), {
        trans: g.to(ctx.typeExpect!),
      }),
    );

    return [
      cjNumber,
      // Multi-line raw strings (`#"raw"#`, `##"raw "quoted"##`, `#'raw'#`)
      rule(
        p
          .delimited({
            capture: p.span(cs.of("#"), { min: 1 }),
            openAfter: '"',
            closePre: '"',
          })
          .emit("str"),
      ),
      rule(
        p
          .delimited({
            capture: p.span(cs.of("#"), { min: 1 }),
            openAfter: "'",
            closePre: "'",
          })
          .emit("str"),
      ),
      // Rune and byte character literals (`r'x'`, `r"x"`, `r'\u{4e2d}'`, `b'x'`)
      charLiteral({ prefix: "r", escape: cjEsc, prevNot: cs.identCont }),
      rule(
        p.choice(
          p.seq(
            p.lit('r"').emit("str"),
            p.look("\\"),
            p.escape(cjEsc).emit("esc"),
            p.lit('"').emit("str"),
          ),
          p.seq('r"', p.notLook(p.char(cs.of('"\n\\'))), p.anyUtf8(), '"').emit("str"),
        ),
        { prevNot: cs.identCont },
      ),
      charLiteral({ prefix: "b", escape: cjEsc, prevNot: cs.identCont }),
      // Quote interpolation (`$(expr)`) and dollar identifiers (`$name`, `$2`)
      lit("$(", "kwd"),
      sigil("$", { start: cs.identCont, cont: cs.identCont, emit: "var" }),
      // Constructor and catch parameter lists (`init(name: String)`, `catch (e: Exception)`)
      rule(
        p.seq(
          p.choice("init", "catch").emit("kwd"),
          p.notLook(p.char(cs.identCont)),
          p.look(p.seq(p.span(cs.ws), "(")),
        ),
        { prevNot: cs.identCont, trans: g.push(ctx.funcAfterName!) },
      ),
      // Property declarations (`prop area: Float64 { get() {...} set(v) {...} }`)
      rule(
        p.seq(
          p.lit("prop").emit("kwd"),
          p.notLook(p.char(cs.identCont)),
          p.span(cs.ws, { min: 1 }),
          identPat().emit("prop"),
        ),
        { prevNot: cs.identCont, trans: g.push(propColon) },
      ),
      // Property accessors (`get() { ... }`, `set(v) { ... }`) without turning calls like `open(f)` into keywords
      rule(
        p.seq(
          p.choice("get", "set").emit("kwd"),
          p.notLook(p.char(cs.identCont)),
          p.look(p.seq(p.span(cs.ws), "(", p.span(cs.not(")\n")), ")", p.span(cs.ws), "{")),
        ),
        { prevNot: cs.identCont },
      ),
      // Typed match patterns (`case e: Exception =>`)
      rule(
        p.seq(
          p.lit("case").emit("kwd"),
          p.notLook(p.char(cs.identCont)),
          p.span(cs.ws, { min: 1 }),
          identPat().emit("var"),
          p.span(cs.ws),
          p.lit(":").emit("punct"),
          p.notLook(p.char(cs.of(":="))),
        ),
        { prevNot: cs.identCont, trans: g.push(ctx.typeExpect!) },
      ),
      // Pattern constructors (`case Point(x, y) =>`, `case Color.Red =>`)
      rule(
        p.seq(
          p.lit("case").emit("kwd"),
          p.notLook(p.char(cs.identCont)),
          p.span(cs.ws, { min: 1 }),
          identPat().emit("type"),
          p.look(p.choice(p.seq(p.span(cs.ws), "("), ".")),
        ),
        { prevNot: cs.identCont },
      ),
      lit(
        [
          "**=",
          "&&=",
          "||=",
          "<<=",
          ">>=",
          "|=",
          "&=",
          "^=",
          "+=",
          "-=",
          "*=",
          "/=",
          "%=",
          "**",
          "|>",
          "~>",
          "++",
          "--",
          "??",
          "<:",
          "<-",
          "=>",
          "..=",
        ],
        "oper",
      ),
      rule(p.seq(p.lit("..").emit("oper"), p.notLook("."))),
    ];
  },
  words: {
    keywords: CJ_KEYWORDS,
    softKeywords:
      "abstract internal open override private protected public redef sealed",
    types: CJ_TYPES,
    constants: CJ_CONSTS,
    typeAfter: "class struct enum interface extend as is where",
    typeAliasAfter: "type",
    typeAfterArrow: true,
    typePathSep: ".",
    typeBinOps: ["<:", "|", "&"],
    typeGroupOpen: ["(", "["],
    typeModifiers: "inout mut",
    funcAfter: "func",
    paramTypes: "colon-return",
    varAfter: "let var const",
    varTyped: true,
    rawIdent: BACKTICK_IDENT,
    camelType: true,
    genericCall: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true },
  strings: [
    strSpec('"').triple().escape(cjEsc).interp(interp.expr("${")),
    strSpec('"').escape(cjEsc).interp(interp.expr("${")),
    strSpec("'").triple().escape(cjEsc).interp(interp.expr("${")),
    strSpec("'").escape(cjEsc).interp(interp.expr("${")),
    strSpec('"').prefix("b").escape(cjEsc),
    strSpec('"').prefix("J").escape(cjEsc),
  ],
  sigils: { prefixes: "@" },
});
