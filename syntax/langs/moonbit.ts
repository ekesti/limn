import {
  type CharSet,
  charLiteral,
  codeLang,
  cs,
  esc,
  lit,
  p,
  rule,
} from "../dsl/index.ts";

const mbtEsc = esc.backslash("hex2", "u4", "uBrace");

const MBT_KEYWORDS =
  "as async break catch const continue declare defer else enum errdefer extend extern fn for guard if impl import in is let loop match mut noraise package priv pub raise return struct suberror test trait try type where while with";

const MBT_SOFT_KEYWORDS =
  "all and extenum first fnalias letrec lexmatch lexscan longest nobreak nocancel not open or proof_assert proof_let readonly traitalias typealias using";

const MBT_TYPES =
  "Array BigInt Bool Byte Bytes BytesView Char Compare Debug Default Double Eq Error FixedArray Float Hash Int Int32 Int64 Iter Json Map Option Ref Result Self Show String StringView UInt UInt32 UInt64 Unit";

const MBT_CONSTS = "true false None Some Ok Err";

const pkgPat = p.seq(
  "@",
  p.char(cs.identStart.union("/")),
  p.span(cs.identCont.union("/")),
);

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
    const upperIdent = () => p.seq(p.char(cs.upper), p.span(cs.identCont));

    // Function and method headers (`fn eval`, `fn[T] Array::push`, `fn Point::length`, `fn(x : Int)`).
    const mbtFnExpect = g.mode("mbtFnExpect");
    const mbtMethodName = g.mode("mbtMethodName").skipSpaces().onNewline(g.stay()).onDefault(g.popReconsume()).rules(
      rule(p.seq("::", identName().emit("func")), { trans: g.to(ctx.funcAfterName!) }),
    );
    mbtFnExpect
      .skipSpaces()
      .onNewline(g.pop())
      .onDefault(g.popReconsume())
      .rules(
        lit("[", "punct", { trans: g.push(ctx.typeParams!) }),
        lit("(", "punct", { trans: g.to(ctx.fnParams!) }),
        rule(p.seq(pkgPat.emit("type"), p.lit(".").emit("punct"))),
        rule(p.seq(upperIdent().emit("type"), p.look("::")), {
          trans: g.to(mbtMethodName),
        }),
        rule(
          p.seq(
            identName().emit("type"),
            p.look("::"),
          ),
          { trans: g.to(mbtMethodName) },
        ),
        rule(identName().emit("func"), { trans: g.to(ctx.funcAfterName!) }),
      );

    // Trait impl headers (`impl Shape for Point`, `impl[T : Show] Show for Array[T]`).
    const mbtImplExpect = g.mode("mbtImplExpect");
    mbtImplExpect
      .skipSpaces()
      .onNewline(g.pop())
      .onDefault(g.popReconsume())
      .rules(
        lit("[", "punct", { trans: g.push(ctx.typeParams!) }),
        rule(p.seq(pkgPat.emit("type"), p.lit(".").emit("punct"))),
        rule(p.seq(p.lit("for").emit("kwd"), p.notLook(p.char(cs.identCont))), {
          trans: g.to(ctx.typeExpect!),
        }),
        rule(identName().emit("type")),
      );

    return [
      mbtNumber,
      // Multi-line string lines (`#|` raw, `$|` interpolated)
      lit("#|", "str", { trans: g.push(mbtRawLine) }),
      lit("$|", "str", { trans: g.push(mbtInterpLine) }),
      // Strings and bytes literals (`"..."`, `b"..."`)
      lit('"', "str", { trans: g.push(mbtStr) }),
      lit('b"', "str", { prevNot: cs.identCont, trans: g.push(mbtStr) }),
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
      // Package references (`@pkg`, `@pkg/sub`, `@pkg.Type::new()`)
      rule(
        p.seq(
          pkgPat.emit("type"),
          p.opt(
            p.seq(
              p.lit(".").emit("punct"),
              upperIdent().emit("type"),
              p.lit("::").emit("punct"),
            ),
          ),
        ),
      ),
      // Visibility modifiers (`pub`, `pub(all)`, `pub(readonly)`, `pub(open)`)
      rule(
        p.seq(
          p.lit("pub").emit("kwd"),
          p.choice(
            p.seq(
              p.lit("(").emit("punct"),
              p.choice("readonly", "all", "open").emit("kwd"),
              p.lit(")").emit("punct"),
            ),
            p.notLook(p.char(cs.identCont)),
          ),
        ),
        { prevNot: cs.identCont },
      ),
      // Trailing derive clause (`} derive(Show, Eq)`) without turning calls like `open(x)` into keywords
      rule(
        p.seq(p.lit("derive").emit("kwd"), p.look(p.seq(p.span(cs.ws), "("))),
        { prevNot: cs.identCont, trans: g.push(ctx.typeExpect!) },
      ),
      // Function and method declarations (`fn eval`, `fn[T] Array::push`, `fn Point::length`)
      rule(p.seq(p.lit("fn").emit("kwd"), p.notLook(p.char(cs.identCont))), {
        prevNot: cs.identCont,
        trans: g.push(mbtFnExpect),
      }),
      // Trait implementations (`impl Shape for Point`, `impl[T : Show] Show for Array[T]`)
      rule(p.seq(p.lit("impl").emit("kwd"), p.notLook(p.char(cs.identCont))), {
        prevNot: cs.identCont,
        trans: g.push(mbtImplExpect),
      }),
      // `impl Trait for Type with method(self) { ... }`
      rule(
        p.seq(
          p.lit("with").emit("kwd"),
          p.notLook(p.char(cs.identCont)),
          p.span(cs.ws, { min: 1 }),
          identName().emit("func"),
          p.look(p.seq(p.span(cs.ws), "(")),
        ),
        { prevNot: cs.identCont, trans: g.push(ctx.funcAfterName!) },
      ),
      // Error type annotations (`-> Int raise ParseError`)
      rule(
        p.seq(
          p.lit("raise").emit("kwd"),
          p.span(cs.ws, { min: 1 }),
          upperIdent().emit("type"),
          p.notLook(p.seq(p.span(cs.ws), "(")),
        ),
        { prevNot: cs.identCont },
      ),
      // Type-qualified paths (`Point::{ ... }`, `ParseError::InvalidChar(c)`, `Array::push`)
      rule(p.seq(upperIdent().emit("type"), p.lit("::").emit("punct")), {
        prevNot: cs.identCont,
      }),
      // Char and byte literals (`'a'`, `'\\u{30}'`, `b'a'`, `b'\\xff'`, `b'\\o101'`)
      charLiteral({ escape: mbtEsc }),
      rule(
        p.choice(
          p.seq(
            p.lit("b'").emit("str"),
            p
              .choice(
                p.seq("\\o", p.span(cs.range("0", "7"), { min: 1, max: 3 })),
                p.seq(p.look("\\"), p.escape(mbtEsc)),
              )
              .emit("esc"),
            p.lit("'").emit("str"),
          ),
          p.seq("b'", p.notLook(p.char(cs.of("'\n\\"))), p.anyUtf8(), "'").emit("str"),
        ),
        { prevNot: cs.identCont },
      ),
      lit("::", "punct"),
      lit([">=..", ">..", "..<=", "..=", "..<", "|>", "<|", "=>"], "oper"),
    ];
  },
  words: {
    keywords: MBT_KEYWORDS,
    softKeywords: MBT_SOFT_KEYWORDS,
    types: MBT_TYPES,
    constants: MBT_CONSTS,
    typeAfter: "struct enum trait suberror extend with as is",
    typeAliasAfter: "type typealias",
    typeAfterArrow: true,
    typePathSep: "::",
    typeGroupOpen: ["("],
    typePrefixRules: [rule(p.seq(pkgPat.emit("type"), p.lit(".").emit("punct")))],
    funcAfter: "fn",
    paramTypes: "colon",
    varAfter: "let const",
    varModifiers: "mut",
    varTyped: true,
    genericCall: "[]",
  },
  comments: { line: "//", block: ["/*", "*/"] },
});
