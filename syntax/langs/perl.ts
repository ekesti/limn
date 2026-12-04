import {
  esc,
  balancedRule,
  cs,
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
  rules: (g) => {
    const dblStr = g.interpString("dblStr", {
      close: '"',
      multiline: true,
      escape: esc.backslash("hex2", "oct3"),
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

    return ({ toExpr, toVal, valRetMode }) => [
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
      string("`", { multiline: true, escape: esc.backslash("hex2", "oct3"), trans: toVal }),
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
