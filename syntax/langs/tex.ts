import {
  cs,
  defineLang,
  lineComment,
  lit,
  nextRune,
  p,
  rule,
  sigil,
  words,
} from "../dsl/index.ts";

const texNumber = p.seq(
  p.span(cs.digit, { min: 1 }),
  p.opt(p.seq(".", p.span(cs.digit, { min: 1 }))),
);

const texTable = words({
  section:
    "part chapter section subsection subsubsection paragraph subparagraph title",
  kwd: "documentclass documentstyle usepackage begin end newcommand renewcommand providecommand def let input include if else fi item label ref eqref pageref cite footnote caption author date maketitle",
});

const texMathShared = [
  lineComment("%"),
  sigil("\\", { start: cs.alpha, cont: cs.alpha, emit: "func" }),
  nextRune("\\", "esc"),
  rule(texNumber.emit("num")),
  lit(["{", "}", "[", "]", "(", ")"], "punct"),
  lit(["^", "_", "+", "-", "=", "<", ">", "*", "/", "&", "|", "!"], "oper"),
] as const;

export default defineLang(
  {
    name: "tex",
    aliases: ["latex"],
    group: "docs",
    extensions: ["tex", "latex"],
  },
  (g) => {
    const text = g.mode("text");
    const mathInline = g.mode("mathInline");
    const mathDisplay = g.mode("mathDisplay");
    const mathParen = g.mode("mathParen");
    const mathBracket = g.mode("mathBracket");
    const mathEnv = g.mode("mathEnv");

    const MATH_ENVS = [
      "align*",
      "align",
      "equation*",
      "equation",
      "gather*",
      "gather",
      "multline*",
      "multline",
      "eqnarray*",
      "eqnarray",
      "displaymath",
      "math",
    ] as const;

    const blankLinePop = rule(p.seq("\n", p.span(cs.ws), "\n"), { trans: g.pop(text) });

    text.rules(
      lineComment("%"),
      rule(
        p.seq(
          p.lit("\\begin").emit("kwd"),
          p.lit("{").emit("punct"),
          p.lit("verbatim").emit("plain"),
          p.lit("}").emit("punct"),
          p.until("\\end{verbatim}", { consumeClose: false }).emit("str"),
        ),
      ),
      rule(
        p.seq(
          p.lit("\\begin").emit("kwd"),
          p.lit("{").emit("punct"),
          p.lit("verbatim*").emit("plain"),
          p.lit("}").emit("punct"),
          p.until("\\end{verbatim*}", { consumeClose: false }).emit("str"),
        ),
      ),
      rule(
        p.seq(
          p.lit("\\begin").emit("kwd"),
          p.lit("{").emit("punct"),
          p.choice(...MATH_ENVS).emit("plain"),
          p.lit("}").emit("punct"),
        ),
        { trans: g.push(mathEnv) },
      ),
      rule(
        p.seq(
          p.seq("\\verb", p.opt("*")).emit("func"),
          p.inlineDelim({ delim: p.char(cs.not(cs.allWs, "*").exclude(cs.alpha)), emit: "str" }),
        ),
      ),
      sigil("\\", { start: cs.alpha, cont: cs.alpha, emit: "func", table: texTable }),
      lit("\\[", "kwd", { trans: g.push(mathBracket) }),
      lit("\\(", "kwd", { trans: g.push(mathParen) }),
      nextRune("\\", "esc"),
      lit("$$", "kwd", { trans: g.push(mathDisplay) }),
      lit("$", "kwd", { trans: g.push(mathInline) }),
      lit(["{", "}", "[", "]", "(", ")"], "punct"),
      lit("&", "oper"),
      rule(texNumber.emit("num"), { prevNot: cs.identCont }),
    );

    mathInline.rules(
      blankLinePop,
      lit("$", "kwd", { trans: g.pop(text) }),
      ...texMathShared,
    );

    mathDisplay.rules(lit("$$", "kwd", { trans: g.pop(text) }), ...texMathShared);

    mathParen.rules(
      blankLinePop,
      lit("\\)", "kwd", { trans: g.pop(text) }),
      ...texMathShared,
    );

    mathBracket.rules(lit("\\]", "kwd", { trans: g.pop(text) }), ...texMathShared);

    mathEnv.rules(
      rule(
        p.seq(
          p.lit("\\end").emit("kwd"),
          p.lit("{").emit("punct"),
          p.choice(...MATH_ENVS).emit("plain"),
          p.lit("}").emit("punct"),
        ),
        { trans: g.pop(text) },
      ),
      ...texMathShared,
    );
  },
);
