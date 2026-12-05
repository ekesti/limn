import {
  cs,
  defineLang,
  esc,
  identRule,
  lineComment,
  lit,
  nextRune,
  p,
  rule,
  sigil,
  string,
  type SyntaxRule,
  words,
} from "../dsl/index.ts";

const NU_WORDS = words({
  kwd: "alias and as break catch const continue def do else error export export-env extern for has hide hide-env if in let like loop match module mut not not-has not-in not-like or overlay return source source-env try use where while xor",
  type: "any binary bool cell-path closure datetime directory duration filepath filesize float glob int list nothing number oneof path range record string table",
  const: "true false null",
});

const NU_UNIT_SUFFIX = p.choice(
  "ns", "us", "µs", "ms", "sec", "min", "hr", "day", "wk",
  p.litFold("kib"), p.litFold("mib"), p.litFold("gib"), p.litFold("tib"), p.litFold("pib"), p.litFold("eib"),
  p.litFold("kb"), p.litFold("mb"), p.litFold("gb"), p.litFold("tb"), p.litFold("pb"), p.litFold("eb"),
  p.litFold("b"),
);

const nuEsc = esc.backslash("hex2", "uBrace");

export default defineLang(
  {
    name: "nu",
    aliases: ["nushell"],
    group: "shell",
    extensions: ["nu"],
  },
  (g) => {
    const root = g.mode("root");
    const interpExpr = g.mode("interpExpr");
    const interpParen = g.mode("interpParen");
    const afterDot = g.afterDot({ start: cs.identStart, cont: cs.hyphenIdent });
    const defName = g
      .mode("defName")
      .skipSpaces()
      .onNewline(g.pop())
      .onDefault(g.popReconsume())
      .rules(
        rule(p.seq(p.char(cs.identStart), p.span(cs.hyphenIdent)).emit("func"), { trans: g.pop() }),
      );

    const dInterp = g.interpString("nuDInterp", {
      close: '"',
      multiline: true,
      exprOpener: "(",
      exprMode: interpExpr,
      extraRules: [nextRune("\\", "esc")],
    });
    const sInterp = g.interpString("nuSInterp", {
      close: "'",
      multiline: true,
      exprOpener: "(",
      exprMode: interpExpr,
    });

    const sharedExpr: SyntaxRule[] = [
      lineComment("#", { prevIn: cs.allWs.union("|([{;") }),
      // Raw strings: r#'...'#, r##'...'##, and r'...'
      rule(
        p
          .delimited({
            open: "r",
            capture: p.span(cs.of("#"), { min: 1, max: 16 }),
            openAfter: "'",
            closePre: "'",
          })
          .emit("str"),
        { prevNot: cs.identCont },
      ),
      string("'", { prefix: "r", multiline: true, escape: esc.none, prevNot: cs.identCont }),
      lit('$"', "str", { trans: g.push(dInterp) }),
      lit("$'", "str", { trans: g.push(sInterp) }),
      string('"', { multiline: true, escape: nuEsc }),
      string("'", { multiline: true, escape: esc.none }),
      string("`", { multiline: true, escape: esc.none }),
      // Cell path / variable: $env, $in, $my-var, $.foo
      sigil("$", { start: cs.identStart, cont: cs.hyphenIdent, emit: "var" }),
      lit("$", "var", { nextIn: cs.of(".") }),
      // CLI flags: --long-flag, -f
      sigil("-", {
        start: cs.alpha.union("-"),
        cont: cs.hyphenIdent,
        prevIn: cs.ws.union("|([{"),
        emit: "prop",
      }),
      // Binary literals: 0x[89 50 4e 47], 0b[1010 0101], 0o[755]
      rule(
        p.choice(
          p.seq(
            p.litFold("0x").emit("num"),
            p.lit("[").emit("punct"),
            p.span(cs.hex.union(cs.allWs)).emit("num"),
            p.opt(p.lit("]").emit("punct")),
          ),
          p.seq(
            p.litFold("0b").emit("num"),
            p.lit("[").emit("punct"),
            p.span(cs.of("01").union(cs.allWs)).emit("num"),
            p.opt(p.lit("]").emit("punct")),
          ),
          p.seq(
            p.litFold("0o").emit("num"),
            p.lit("[").emit("punct"),
            p.span(cs.range("0", "7").union(cs.allWs)).emit("num"),
            p.opt(p.lit("]").emit("punct")),
          ),
        ),
        { prevNot: cs.identCont },
      ),
      // Hex, octal, binary, decimal numbers with optional duration/filesize suffix
      rule(
        p
          .seq(
            p.choice(
              p.seq("0", p.char(cs.of("xX")), p.span(cs.hex.union("_"), { min: 1 })),
              p.seq("0", p.char(cs.of("oO")), p.span(cs.range("0", "7").union("_"), { min: 1 })),
              p.seq("0", p.char(cs.of("bB")), p.span(cs.of("01_"), { min: 1 })),
              p.seq(
                p.span(cs.digit, { min: 1 }),
                p.span(cs.digit.union("_")),
                p.opt(p.seq(".", p.span(cs.digit, { min: 1 }), p.span(cs.digit.union("_")))),
                p.opt(p.seq(p.char(cs.of("eE")), p.opt(p.char(cs.of("+-"))), p.span(cs.digit, { min: 1 }))),
                p.opt(p.seq(NU_UNIT_SUFFIX, p.notLook(p.char(cs.identCont)))),
              ),
            ),
            p.notLook(p.char(cs.identCont)),
          )
          .emit("num"),
        { prevNot: cs.identCont },
      ),
      lit(["..=", "..<", "...", "..", "|>", "->", "=>", "++=", "++", "+=", "-=", "*=", "/=", "==", "!=", "<=", ">=", "=~", "!~"], "oper"),
      lit(["|", "+", "-", "*", "/", "%", "=", "<", ">", "!", "?"], "oper"),
      lit(".", "punct", { trans: g.push(afterDot) }),
      lit(["{", "}", "[", "]", ",", ";", ":"], "punct"),
      identRule({ cont: cs.hyphenIdent, table: NU_WORDS })
        .fallback("var")
        .beforeTable(p.seq(":", p.notLook(":")), "prop", { noSpace: true })
        .callParen()
        .onWord("def", g.push(defName))
        .toRule(),
    ];

    root.skipSpaces().rules(
      ...sharedExpr,
      lit(["(", ")"], "punct"),
    );

    interpExpr.skipSpaces().rules(
      lit(")", "kwd", { trans: g.pop() }),
      lit("(", "punct", { trans: g.push(interpParen) }),
      ...sharedExpr,
    );

    interpParen.skipSpaces().rules(
      lit(")", "punct", { trans: g.pop() }),
      lit("(", "punct", { trans: g.push(interpParen) }),
      ...sharedExpr,
    );
  },
);
