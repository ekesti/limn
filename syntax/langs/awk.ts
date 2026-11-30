import {
  CODE_OPER,
  cs,
  defineLang,
  ident,
  lineComment,
  lit,
  number,
  p,
  regexLiteral,
  rule,
  sigilIdent,
  string,
  type SyntaxRule,
  type Trans,
  words,
} from "../dsl/index.ts";

const awkTable = words({
  kwd: "BEGIN END BEGINFILE ENDFILE break continue delete do else exit for function getline if in next nextfile print printf return switch case default while",
  const:
    "ARGC ARGIND ARGV CONVFMT ENVIRON ERRNO FILENAME FNR FS IGNORECASE NF NR OFMT OFS ORS RLENGTH RS RSTART SUBSEP",
});

export default defineLang(
  {
    name: "awk",
    aliases: ["gawk"],
    group: "shell",
    extensions: ["awk", "gawk"],
  },
  (g) => {
    const root = g.mode("root");
    const rootVal = g.mode("rootVal");

    const buildRules = (
      allowRegex: boolean,
      toExpr: Trans | undefined,
      toVal: Trans | undefined,
    ): SyntaxRule[] => {
      const rules: SyntaxRule[] = [
        lineComment("#"),
        string('"', { escape: "backslash", trans: toVal }),
      ];
      if (allowRegex) {
        rules.push(regexLiteral("", { trans: toVal }));
      }
      rules.push(
        // Positional field ($0, $1, $2) and named field ($NF)
        rule(p.seq("$", p.span(cs.digit, { min: 1 })).emit("var"), { trans: toVal }),
        sigilIdent("$", { emit: "var", trans: toVal }),
        ident({
          table: awkTable,
          callParen: true,
          fallback: "plain",
          kwdTrans: toExpr,
          trans: toVal,
        }),
        number({ trans: toVal }),
        lit(["(", "[", "{", "}", ",", ";", ":"], "punct", { trans: toExpr }),
        lit([")", "]"], "punct", { trans: toVal }),
        lit(CODE_OPER, "oper", { trans: toExpr }),
      );
      return rules;
    };

    root.skipSpaces().rules(...buildRules(true, undefined, g.to(rootVal)));
    rootVal
      .skipSpaces()
      .onNewline(g.to(root))
      .rules(...buildRules(false, g.to(root), undefined));
  },
);
