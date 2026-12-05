import {
  esc,
  balancedRule,
  cs,
  heredoc,
  lit,
  p,
  pairedDelimBody,
  regexCodeLang,
  rule,
  sigilIdent,
  string,
} from "../dsl/index.ts";

export default regexCodeLang({
  name: "perl",
  aliases: ["pl", "pm"],
  group: "scripting",
  extensions: ["pl", "pm", "t"],
  words: {
    keywords:
      "BEGIN CHECK END INIT UNITCHECK and cmp continue default do else elsif eq eval for foreach given goto grep gt ge if last le local lt map my ne next no not or our package print redo ref require return say split state sub unless until use wantarray when while xor die warn defined undef bless tie untie shift unshift push pop splice keys values each delete exists",
    constants: "__FILE__ __LINE__ __PACKAGE__ __SUB__ __END__ __DATA__ ARGV STDIN STDOUT STDERR",
    exprKeywords:
      "return if unless elsif while until and or not xor print say die warn grep map split",
    funcAfter: "sub",
  },
  regex: { flags: "msixpodualngc", allowDoubleSlash: true },
  rules: (g, { root }) => {
    const perlEscSpec = esc.backslash("hex2", "oct3");
    const dblStr = g.interpString("dblStr", {
      close: '"',
      multiline: true,
      escape: perlEscSpec,
      extraRules: [
        balancedRule("${", "}", "var"),
        balancedRule("@{", "}", "var"),
        sigilIdent("$", { cont: cs.identCont.union(":"), emit: "var" }),
        sigilIdent("@", { cont: cs.identCont.union(":"), emit: "var" }),
      ],
    });
    const singleStr = g.interpString("singleStr", {
      close: "'",
      multiline: true,
      escLits: ["\\'", "\\\\"],
    });
    const heredocStr = g.mode("heredocStr");
    heredocStr
      .defaultKind("str")
      .onNewline(g.stay())
      .rules(
        rule(p.escape(perlEscSpec).emit("esc")),
        balancedRule("${", "}", "var"),
        balancedRule("@{", "}", "var"),
        sigilIdent("$", { cont: cs.identCont.union(":"), emit: "var" }),
        sigilIdent("@", { cont: cs.identCont.union(":"), emit: "var" }),
      );

    const delimWord = p.seq(p.char(cs.identStart), p.span(cs.identCont, { max: 31 }));
    const restOfLine = p.span(cs.not("\n")).embedMode(root);
    const perlQuotedDoc = heredoc()
      .space(p.span(cs.ws))
      .restOfLine(restOfLine)
      .delim((cap) => p.choice(p.seq("'", cap(delimWord), "'"), p.seq("\\", cap(delimWord))));
    const perlInterpQuotedDoc = heredoc()
      .space(p.span(cs.ws))
      .restOfLine(restOfLine)
      .delim((cap) =>
        p.choice(p.seq('"', cap(delimWord), '"'), p.seq("`", cap(delimWord), "`")),
      )
      .bodyMode(heredocStr, "str");
    const perlBareDoc = heredoc()
      .noSpace()
      .restOfLine(restOfLine)
      .delim((cap) => cap(delimWord))
      .bodyMode(heredocStr, "str");
    const perlQuotedHeredocs = [
      perlQuotedDoc.open("<<~", { strip: "ws" }),
      perlInterpQuotedDoc.open("<<~", { strip: "ws" }),
      perlQuotedDoc.open("<<"),
      perlInterpQuotedDoc.open("<<"),
    ];
    const perlBareHeredocs = [
      perlBareDoc.open("<<~", { strip: "ws" }),
      perlBareDoc.open("<<"),
    ];

    const perlEsc = p.seq("\\", p.anyUtf8());
    const perlFlat = (d: string) => p.repeat(p.choice(perlEsc, p.char(cs.not(d + "\n"))));
    const perlQuoteBody = pairedDelimBody({ singleLineFlat: true });
    const perlFlatDelims = ["/", "|", "!", "#", "@"] as const;
    const perlPairs: readonly [string, string][] = [
      ["{", "}"],
      ["(", ")"],
      ["[", "]"],
      ["<", ">"],
    ];
    const perlSubstBody = p.choice(
      ...perlFlatDelims.map((d) => p.seq(d, perlFlat(d), d, perlFlat(d), d)),
      ...perlPairs.map(([o, c]) =>
        p.seq(
          o,
          p.balanced(o, c, { skip: perlEsc }),
          p.span(cs.ws),
          o,
          p.balanced(o, c, { skip: perlEsc }),
        ),
      ),
    );
    const perlMatchBody = p.choice(
      ...perlFlatDelims.map((d) => p.seq(d, perlFlat(d), d)),
      ...perlPairs.map(([o, c]) => p.seq(o, p.balanced(o, c, { skip: perlEsc }))),
    );

    return ({ allowRegex, toExpr, toVal, valRetMode }) => [
      // POD documentation block (=pod / =head1 ... =cut)
      rule(
        p
          .seq(
            "=",
            p.char(cs.alpha),
            p.until("\n=cut", { consumeClose: true }),
            p.span(cs.not("\n")),
          )
          .emit("cmnt"),
        { atLineStart: true, trans: toVal },
      ),
      // Substitution / transliteration (s///, tr///, y///) and quote-like operators (q, qq, qw, qx, qr, m)
      rule(
        p.seq(p.choice("tr", "s", "y"), perlSubstBody, p.span(cs.of("msixpodualngcer"))).emit("str"),
        { prevNot: cs.identCont.union(">"), trans: toVal },
      ),
      rule(
        p
          .seq(p.choice("qq", "qw", "qx", "qr", "q"), perlQuoteBody, p.span(cs.of("msixpodualngc")))
          .emit("str"),
        { prevNot: cs.identCont.union(">"), trans: toVal },
      ),
      rule(
        p.seq("m", perlMatchBody, p.span(cs.of("msixpodualngc"))).emit("str"),
        { prevNot: cs.identCont.union(">"), trans: toVal },
      ),
      lit('"', "str", { trans: g.push(dblStr, { returnTo: valRetMode }) }),
      lit("'", "str", { trans: g.push(singleStr, { returnTo: valRetMode }) }),
      string("`", { multiline: true, escape: perlEscSpec, trans: toVal }),
      ...perlQuotedHeredocs.map((h) => h.toRule({ trans: toVal })),
      // Bare `<<EOF` / `<<~EOF` only in expression position so `1<<BIT` stays a bit shift.
      ...(allowRegex ? perlBareHeredocs.map((h) => h.toRule({ trans: toVal })) : []),
      // Special punctuation variables ($_, $1, $@, $!, $?, $$, $/)
      rule(
        p
          .seq("$", p.choice(p.span(cs.digit, { min: 1 }), p.char(cs.of("_@!?$/\\^&`'+."))))
          .emit("var"),
        { trans: toVal },
      ),
      sigilIdent("$", { cont: cs.identCont.union(":"), emit: "var", trans: toVal }),
      sigilIdent("@", { cont: cs.identCont.union(":"), emit: "var", trans: toVal }),
      sigilIdent("%", { cont: cs.identCont.union(":"), emit: "var", trans: toVal }),
      lit(["->", "::", "=>"], "oper", { trans: toExpr }),
    ];
  },
});
