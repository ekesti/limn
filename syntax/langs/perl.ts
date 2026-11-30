import {
  balancedRule,
  CODE_OPER,
  cs,
  defineLang,
  ident,
  lineComment,
  lit,
  type ModeRef,
  number,
  p,
  regexLiteral,
  rule,
  sigilIdent,
  string,
  type SyntaxRule,
  type SyntaxWordTrans,
  type Trans,
  words,
} from "../dsl/index.ts";

const PERL_EXPR_KWDS = [
  "return",
  "if",
  "unless",
  "elsif",
  "while",
  "until",
  "and",
  "or",
  "not",
  "xor",
  "print",
  "say",
  "die",
  "warn",
  "grep",
  "map",
  "split",
] as const;

const perlTable = words({
  kwd: "BEGIN CHECK END INIT UNITCHECK and cmp continue default do else elsif eq eval for foreach given goto grep gt ge if last le local lt map my ne next no or our package print redo ref require return say state sub unless until use wantarray when while xor die warn defined undef bless tie untie shift unshift push pop splice keys values each delete exists",
  const: "__FILE__ __LINE__ __PACKAGE__ __SUB__ __END__ __DATA__ ARGV STDIN STDOUT STDERR",
});

export default defineLang(
  {
    name: "perl",
    aliases: ["pl", "pm"],
    group: "scripting",
    extensions: ["pl", "pm", "t"],
  },
  (g) => {
    const root = g.mode("root");
    const rootVal = g.mode("rootVal");
    const dblStr = g.interpString("dblStr", {
      close: '"',
      multiline: true,
      backslashEscapes: true,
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

    const buildRules = (
      allowRegex: boolean,
      toExpr: Trans | undefined,
      toVal: Trans | undefined,
      valRetMode: ModeRef,
    ): SyntaxRule[] => {
      const wordTrans: SyntaxWordTrans[] = PERL_EXPR_KWDS.map((kw) => ({
        word: kw,
        trans: toExpr ?? g.stay(),
      }));
      const rules: SyntaxRule[] = [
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
        lineComment("#"),
        lit('"', "str", { trans: g.push(dblStr, { returnTo: valRetMode }) }),
        lit("'", "str", { trans: g.push(singleStr, { returnTo: valRetMode }) }),
        string("`", { multiline: true, escape: "backslash", trans: toVal }),
      ];
      if (allowRegex) {
        rules.push(regexLiteral("msixpodualngc", { allowDoubleSlash: true, trans: toVal }));
      }
      rules.push(
        // Special punctuation variables ($_, $1, $@, $!, $?, $$, $/)
        rule(
          p
            .seq(
              "$",
              p.choice(p.span(cs.digit, { min: 1 }), p.char(cs.of("_@!?$/\\^&`'+."))),
            )
            .emit("var"),
          { trans: toVal },
        ),
        sigilIdent("$", { cont: cs.identCont.union(":"), emit: "var", trans: toVal }),
        sigilIdent("@", { cont: cs.identCont.union(":"), emit: "var", trans: toVal }),
        sigilIdent("%", { cont: cs.identCont.union(":"), emit: "var", trans: toVal }),
        lit(["->", "::", "=>"], "oper", { trans: toExpr }),
        ident({
          table: perlTable,
          callParen: true,
          wordTrans,
          fallback: "plain",
          trans: toVal,
        }),
        number({ trans: toVal }),
        lit(["(", "[", "{", ",", ";", ":"], "punct", { trans: toExpr }),
        lit([")", "]", "}"], "punct", { trans: toVal }),
        lit(CODE_OPER, "oper", { trans: toExpr }),
      );
      return rules;
    };

    root.skipSpaces().rules(...buildRules(true, undefined, g.to(rootVal), rootVal));
    rootVal
      .skipSpaces()
      .onNewline(g.to(root))
      .rules(...buildRules(false, g.to(root), undefined, rootVal));
  },
);
