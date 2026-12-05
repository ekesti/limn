import { cs, defineLang, lit, p, rule } from "../dsl/index.ts";

const regexEscapePat = p.choice(
  p
    .seq(
      "\\",
      p.choice(
        p.seq(p.notLook(p.char(cs.of("pPkuxc"))), p.anyUtf8()),
        p.seq(p.char(cs.of("pP")), "{", p.span(cs.not("}\n{"), { min: 1 }), "}"),
        p.seq("k<", p.span(cs.not(">\n<"), { min: 1 }), ">"),
        p.seq("u{", p.span(cs.hex, { min: 1 }), "}"),
        p.seq("u", p.char(cs.hex), p.char(cs.hex), p.char(cs.hex), p.char(cs.hex)),
        p.seq("x", p.char(cs.hex), p.char(cs.hex)),
        p.seq("c", p.char(cs.alpha)),
        p.anyUtf8(),
      ),
    )
    .emit("esc"),
  "\\",
);

const regexCharClassPat = p
  .seq(
    "[",
    p.opt("^"),
    p.choice(
      // JS empty negated class `[^]` (not followed by another `]` on the same line)
      p.seq(
        "]",
        p.notLook(
          p.seq(
            p.repeat(
              p.choice(p.span(cs.not("]\\\n"), { min: 1 }), p.seq("\\", p.char(cs.not("\n")))),
            ),
            "]",
          ),
        ),
      ),
      p.seq(
        p.opt("]"),
        p.repeat(
          p.choice(
            // Nested character class (JS `v`-mode `[\p{Letter}--[A-Z]]` or POSIX `[[:alpha:]]`)
            p.seq("[", p.balanced("[", "]", { skip: p.seq("\\", p.char(cs.not("\n"))), requireClose: true, stop: cs.of("\n") })),
            p.span(cs.not("]\\[\n"), { min: 1 }),
            p.seq("\\", p.char(cs.not("\n"))),
            p.char(cs.of("\\[")),
          ),
        ),
        p.opt("]"),
      ),
    ),
  )
  .emit("type");

const regexGroupIntroPat = p.seq(
  p.lit("(").emit("punct"),
  p.choice(
    p.seq("?", p.char(cs.of(":=!>"))).emit("oper"),
    p.seq("?<", p.char(cs.of("=!"))).emit("oper"),
    p.seq(
      p.choice("?P<", "?<").emit("oper"),
      p.seq(p.char(cs.identStart), p.span(cs.identCont)).emit("var"),
      p.lit(">").emit("oper"),
    ),
    p.seq(
      p.lit("?").emit("oper"),
      p.span(cs.alpha.union("-"), { min: 1 }).emit("kwd"),
      p.choice(p.lit(":").emit("oper"), p.look(")")),
    ),
  ),
);

const regexQuantifierPat = p
  .seq("{", p.span(cs.of(",")), p.char(cs.digit), p.span(cs.digit.union(",")), "}")
  .emit("oper");

export default defineLang(
  {
    name: "regex",
    aliases: ["regexp"],
    group: "shell",
  },
  (g) => {
    g.mode("root").rules(
      rule(regexEscapePat),
      rule(regexCharClassPat),
      rule(regexGroupIntroPat),
      lit(["(", ")", "|"], "punct"),
      lit(["*", "+", "?", "^", "$"], "oper"),
      rule(regexQuantifierPat),
    );
  },
);
