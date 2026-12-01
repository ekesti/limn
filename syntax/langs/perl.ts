import {
  balancedRule,
  cs,
  lit,
  p,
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
      "BEGIN CHECK END INIT UNITCHECK and cmp continue default do else elsif eq eval for foreach given goto grep gt ge if last le local lt map my ne next no or our package print redo ref require return say state sub unless until use wantarray when while xor die warn defined undef bless tie untie shift unshift push pop splice keys values each delete exists",
    constants: "__FILE__ __LINE__ __PACKAGE__ __SUB__ __END__ __DATA__ ARGV STDIN STDOUT STDERR",
    exprKeywords:
      "return if unless elsif while until and or not xor print say die warn grep map split",
  },
  regex: { flags: "msixpodualngc", allowDoubleSlash: true },
  rules: (g) => {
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
      lit('"', "str", { trans: g.push(dblStr, { returnTo: valRetMode }) }),
      lit("'", "str", { trans: g.push(singleStr, { returnTo: valRetMode }) }),
      string("`", { multiline: true, escape: "backslash", trans: toVal }),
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
