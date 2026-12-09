import {
  type CharSet,
  charLiteral,
  codeLang,
  cs,
  esc,
  lit,
  p,
  rule,
  sigil,
} from "../dsl/index.ts";

const mbtEsc = esc.backslash("hex2", "u4", "uBrace");

const MBT_KEYWORDS =
  "as async break catch const continue declare defer else enum errdefer extend extern fn for guard if impl import in is let loop match mut noraise package priv pub raise return struct suberror test trait try type where while with";

const MBT_SOFT_KEYWORDS =
  "all and derive extenum first fnalias letrec lexmatch lexscan longest nobreak nocancel not open or proof_assert proof_let readonly traitalias typealias using";

const MBT_TYPES =
  "Array BigInt Bool Byte Bytes BytesView Char Compare Debug Default Double Eq Error FixedArray Float Hash Int Int32 Int64 Iter Json Map Option Ref Result Self Show String StringView UInt UInt32 UInt64 Unit";

const MBT_CONSTS = "true false";

/** Digit run with `_` separators (`1_000`, `0xFF_FF`). */
const mbtDigits = (set: CharSet) => p.seq(p.char(set), p.span(set.union("_")));

const mbtExponent = p.seq(
  p.char(cs.of("eE")),
  p.opt(p.char(cs.of("+-"))),
  mbtDigits(cs.digit),
);

const mbtNumber = rule(
  p
    .seq(
      p.choice(
        p.seq(p.litFold("0x"), mbtDigits(cs.hex)),
        p.seq(p.litFold("0o"), mbtDigits(cs.range("0", "7"))),
        p.seq(p.litFold("0b"), mbtDigits(cs.of("01"))),
        p.seq(
          mbtDigits(cs.digit),
          p.opt(p.seq(".", p.char(cs.digit), p.span(cs.digit.union("_")))),
          p.opt(mbtExponent),
        ),
      ),
      p.opt(p.choice("UL", "U", "L", "N", "F")),
      p.notLook(p.char(cs.identCont)),
    )
    .emit("num"),
  { prevNot: cs.identCont },
);

export default codeLang({
  name: "moonbit",
  aliases: ["mbt"],
  group: "functional",
  extensions: ["mbt", "mbti"],
  dotLeadingNumber: false,
  rules: (g, ctx) => {
    // `\{expr}` interpolation shared by strings, bytes literals, and `$|` lines.
    const mbtInterp = g.delimPair({
      name: "mbtInterp",
      nestedName: "mbtInterpNested",
      open: "{",
      close: "}",
      outerCloseKind: "kwd",
      innerPairs: [
        ["(", ")"],
        ["[", "]"],
      ],
    });
    ctx.inheritRoot(mbtInterp.outer, { beforePunct: mbtInterp.outerPrefix });
    ctx.inheritRoot(mbtInterp.nested, { beforePunct: mbtInterp.nestedPrefix });

    // `\o102` byte escapes are not covered by `esc.backslash` features.
    const octEscape = rule(
      p.seq("\\o", p.span(cs.range("0", "7"), { min: 1, max: 3 })).emit("esc"),
    );
    const mbtStr = g.interpString("mbtStr", {
      close: '"',
      exprOpener: "\\{",
      exprMode: mbtInterp.outer,
      escape: mbtEsc,
      extraRules: [octEscape],
    });
    const mbtRawLine = g.mode("mbtRawLine").defaultKind("str").onNewline(g.pop());
    const mbtInterpLine = g
      .mode("mbtInterpLine")
      .defaultKind("str")
      .onNewline(g.pop())
      .rules(
        lit("\\{", "kwd", { trans: g.push(mbtInterp.outer) }),
        octEscape,
        rule(p.escape(mbtEsc).emit("esc")),
      );

    // Attributes occupy one line (`#derive(Eq)`, `#custom.attribute(key="value")`).
    const mbtAttrBody = g.mode("mbtAttrBody").skipSpaces().onNewline(g.pop());
    ctx.inheritRoot(mbtAttrBody, {
      beforePunct: [
        lit(")", "punct", { trans: g.pop() }),
        lit("(", "punct", { trans: g.push(mbtAttrBody) }),
      ],
    });
    const mbtAttrArgs = g.expect(
      "mbtAttrArgs",
      lit("(", "punct", { trans: g.push(mbtAttrBody) }),
    );
    const attrName = p.seq(
      p.char(cs.identStart),
      p.span(cs.identCont),
      p.repeat(p.seq(".", p.char(cs.identStart), p.span(cs.identCont))),
    );
    const identName = () => p.seq(p.char(cs.identStart), p.span(cs.identCont));

    return [
      mbtNumber,
      // Multi-line string lines (`#|` raw, `$|` interpolated)
      lit("#|", "str", { trans: g.push(mbtRawLine) }),
      lit("$|", "str", { trans: g.push(mbtInterpLine) }),
      // Strings and bytes literals (`"..."`, `b"..."`)
      lit(['"', 'b"'], "str", { trans: g.push(mbtStr) }),
      // Regex literals (`re"..."`, `reb"..."`)
      rule(
        p.seq(
          p.choice(p.lit('re"').emit("str"), p.lit('reb"').emit("str")),
          p
            .repeat(
              p.choice(
                p.span(cs.not('"\\\n'), { min: 1 }),
                p.seq("\\", p.char(cs.not("\n"))),
              ),
            )
            .embed("regex", "str"),
          p.lit('"').emit("str"),
        ),
        { prevNot: cs.identCont },
      ),
      // Attributes
      rule(p.seq(p.lit("#").emit("kwd"), attrName.emit("kwd")), {
        prevNot: cs.identCont,
        trans: g.push(mbtAttrArgs),
      }),
      // Package references (`@pkg`, `@pkg/sub`, `@pkg.name`)
      sigil("@", {
        start: cs.identStart.union("/"),
        cont: cs.identCont.union("/"),
        emit: "type",
      }),
      // Visibility modifiers (`pub`, `pub(all)`, `pub(readonly)`, `pub(open)`)
      rule(
        p.seq(
          p.lit("pub").emit("kwd"),
          p.opt(
            p.seq(
              p.lit("(").emit("punct"),
              p.choice("readonly", "all", "open").emit("kwd"),
              p.lit(")").emit("punct"),
            ),
          ),
        ),
        { prevNot: cs.identCont },
      ),
      // Method declarations (`fn Type::method(self : Self) -> Int`)
      rule(
        p.seq(
          p.lit("fn").emit("kwd"),
          p.span(cs.ws, { min: 1 }),
          p.seq(p.char(cs.upper), p.span(cs.identCont)).emit("type"),
          p.lit("::").emit("punct"),
          identName().emit("func"),
          p.look(p.seq(p.span(cs.ws), p.choice("(", "["))),
        ),
        { prevNot: cs.identCont, trans: g.push(ctx.funcAfterName!) },
      ),
      // `impl Trait for Type`
      rule(
        p.seq(
          p.lit("impl").emit("kwd"),
          p.span(cs.ws, { min: 1 }),
          identName().emit("type"),
          p.span(cs.ws, { min: 1 }),
          p.lit("for").emit("kwd"),
          p.span(cs.ws, { min: 1 }),
          identName().emit("type"),
        ),
        { prevNot: cs.identCont },
      ),
      // `impl Trait for Type with method(self) { ... }`
      rule(
        p.seq(
          p.lit("with").emit("kwd"),
          p.notLook(p.char(cs.identCont)),
          p.span(cs.ws, { min: 1 }),
          identName().emit("func"),
          p.look(p.seq(p.span(cs.ws), "(")),
        ),
        { prevNot: cs.identCont },
      ),
      // Char and byte literals (`'a'`, `'\\u{30}'`, `b'a'`, `b'\\xff'`)
      charLiteral({ escape: mbtEsc }),
      charLiteral({ prefix: "b", escape: mbtEsc }),
      lit("::", "punct"),
      lit([">=..", ">..", "..<=", "..=", "..<", "|>", "<|", "=>"], "oper"),
    ];
  },
  words: {
    keywords: MBT_KEYWORDS,
    softKeywords: MBT_SOFT_KEYWORDS,
    softKeywordKeepBefore: "(",
    types: MBT_TYPES,
    constants: MBT_CONSTS,
    typeAfter: "struct enum trait suberror impl extend with as is",
    typeAliasAfter: "type typealias",
    typeAfterArrow: true,
    typePathSep: "::",
    typeGroupOpen: ["("],
    funcAfter: "fn",
    paramTypes: "colon",
    varAfter: "let const",
    varModifiers: "mut",
    varTyped: true,
    genericCall: "[]",
  },
  comments: { line: "//", block: ["/*", "*/"] },
});
