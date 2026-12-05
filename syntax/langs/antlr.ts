import { esc, codeLang, cs, p, rule } from "../dsl/index.ts";

export default codeLang({
  name: "antlr",
  aliases: ["g4"],
  group: "data",
  extensions: ["g4"],
  afterDot: false,
  words: {
    keywords:
      "catch channels finally fragment grammar import lexer locals mode options parser private protected public returns throws tokens",
    constants: "EOF skip more popMode pushMode type channel",
    typeAfter: "grammar mode",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    { quote: "'", escape: esc.backslash("u4", "uBrace") },
    { quote: '"', escape: esc.backslash("u4") },
  ],
  rules: [
    // Parser rule return/local parameter blocks (`returns [int value]`, `locals [int depth]`)
    rule(
      p.seq(
        p.choice("returns", "locals").emit("kwd"),
        p.notLook(p.char(cs.identCont)),
        p.span(cs.allWs),
        p.lit("[").emit("punct"),
      ),
      { prevNot: cs.identCont },
    ),
    // Named action (@header, @members, @lexer::members)
    rule(
      p
        .seq(
          "@",
          p.char(cs.identStart),
          p.span(cs.identCont),
          p.opt(p.seq("::", p.char(cs.identStart), p.span(cs.identCont))),
        )
        .emit("var"),
    ),
    // Rule alternative label (#AddExpr, # MulExpr)
    rule(p.seq("#", p.span(cs.ws), p.char(cs.identStart), p.span(cs.identCont)).emit("section")),
    // Lexer character set ([a-zA-Z0-9_]+) without swallowing parser rule params like expr[int x]
    rule(
      p
        .limit(
          256,
          p.seq(
            "[",
            p.repeat(p.choice(p.seq("\\", p.anyUtf8()), p.span(cs.not("]\\\n"), { min: 1 }))),
            "]",
          ),
        )
        .emit("str"),
      { prevNot: cs.identCont },
    ),
  ],
});
