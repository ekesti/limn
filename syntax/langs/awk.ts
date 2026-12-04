import { esc, cs, p, regexCodeLang, regexLiteral, rule, sigilIdent, string } from "../dsl/index.ts";

export default regexCodeLang({
  name: "awk",
  aliases: ["gawk"],
  group: "shell",
  extensions: ["awk", "gawk"],
  words: {
    keywords:
      "BEGIN END BEGINFILE ENDFILE break continue delete do else exit for function getline if in next nextfile print printf return switch case default while",
    constants:
      "ARGC ARGIND ARGV CONVFMT ENVIRON ERRNO FILENAME FNR FS IGNORECASE NF NR OFMT OFS ORS RLENGTH RS RSTART SUBSEP",
    exprKeywords: "all",
  },
  regex: { flags: "", allowDoubleSlash: true },
  exprPunct: ["(", "[", "{", "}", ",", ";", ":"],
  valPunct: [")", "]"],
  rules: () => ({ toVal }) => [
    // GAWK strongly-typed regex constant (@/[a-z]+/)
    regexLiteral("", { prefix: "@", allowDoubleSlash: true, trans: toVal }),
    string('"', { escape: esc.backslash("hex2", "oct3"), trans: toVal }),
    // Positional field ($0, $1, $2) and named field ($NF)
    rule(p.seq("$", p.span(cs.digit, { min: 1 })).emit("var"), { trans: toVal }),
    sigilIdent("$", { emit: "var", trans: toVal }),
  ],
});
