import { codeLang, cs, esc, lit, p, rule, strSpec } from "../dsl/index.ts";

const rakuVar = rule(
  p
    .seq(
      p.char(cs.of("$@%&")),
      p.opt(p.char(cs.of("!.*?^:=~"))),
      p.char(cs.identStart),
      p.span(cs.identCont.union(":")),
    )
    .emit("var"),
);

export default codeLang({
  name: "raku",
  aliases: ["perl6", "p6"],
  group: "scripting",
  extensions: ["raku", "rakumod", "rakutest", "p6", "pm6", "pl6"],
  words: {
    keywords:
      "BEGIN CATCH CHECK CLASS CONTROL END ENTER FIRST INIT KEEP LAST LEAVE NEXT POST PRE QUIT UNDO as atomic augmenting class constant continue default defer die do else elsif enum fail for gather given grammar has if import is last let loop method module multi my need next orwith our proto race redo regex require return role rule self state sub submethod subset supply take temp token try unit unless until use when whenever while with without",
    types:
      "Any Array Bool Buf Callable Complex Cool Date DateTime Hash Int IO Junction List Map Match Mu Num Pair Promise Rat Regex Seq Set Slip Str Sub Supply UInt Version",
    constants: "True False Nil Inf NaN Empty",
    typeAfter: "class role grammar module enum subset",
    funcAfter: "sub method submethod regex token rule",
  },
  comments: { line: "#" },
  strings: [
    strSpec('"')
      .multiline()
      .escape(esc.backslash("hex2", "u4", "uBrace"))
      .interp({ open: "{", pairOpen: "{", pairClose: "}", outerClose: "}", bareDollar: true })
      .extraRules([rakuVar]),
    strSpec("'").multiline().escLits("\\'", "\\\\"),
  ],
  rules: [
    // Pod documentation block (=begin ... =end)
    rule(
      p
        .seq(
          "=begin",
          p.span(cs.not("\n")),
          p.until("\n=end", { consumeClose: true }),
          p.span(cs.not("\n")),
        )
        .emit("cmnt"),
      { atLineStart: true },
    ),
    rakuVar,
    rule(p.seq("$", p.choice(p.span(cs.digit, { min: 1 }), p.char(cs.of("_/!")))).emit("var")),
    lit(
      ["===", "=!=", "<=>", "<->", "^..^", "^..", "..^", "::=", ":=", "->", "=>", "!~~", "~~", "&&", "||", "//"],
      "oper",
    ),
  ],
});
