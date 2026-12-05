import { codeLang, cs, esc, hexFloat, p, rule, string, strSpec } from "../dsl/index.ts";

export default codeLang({
  name: "r",
  group: "scripting",
  extensions: ["r"],
  afterDot: false,
  rules: [
    hexFloat(),
    // Leading-dot floats (`.5`, `.5e-2`) before `.`-prefixed R identifiers (`.Machine`, `..1`)
    rule(
      p
        .seq(
          ".",
          p.span(cs.digit, { min: 1 }),
          p.opt(p.seq(p.char(cs.of("eE")), p.opt(p.char(cs.of("+-"))), p.span(cs.digit, { min: 1 }))),
          p.opt(p.char(cs.of("Li"))),
        )
        .emit("num"),
      { prevNot: cs.identCont.union(".") },
    ),
    // R 4.0+ raw strings: r"(...)", r"---(...)---", R'[...]', r"{...}"
    ...(
      [
        ["(", ")"],
        ["[", "]"],
        ["{", "}"],
      ] as const
    ).flatMap(([openB, closeB]) =>
      (['"', "'"] as const).map((q) =>
        rule(
          p
            .delimited({
              open: p.choice(`r${q}`, `R${q}`),
              capture: p.span(cs.of("-")),
              openAfter: openB,
              closePre: closeB,
              closePost: q,
            })
            .emit("str"),
        ),
      ),
    ),
    // Backtick-quoted non-syntactic identifiers (`a b`, `if`)
    string("`", { escape: esc.skip, emit: "var" }),
    // Infix operators (%in%, %>%, %*%, %%, %/%)
    rule(p.seq("%", p.span(cs.not(cs.allWs, "%")), "%").emit("oper")),
  ],
  words: {
    keywords:
      "break else for function if in next repeat return while library require source stop warning message",
    types:
      "character complex factor integer list logical matrix numeric vector",
    constants:
      "TRUE FALSE NULL NA NaN Inf NA_integer_ NA_real_ NA_complex_ NA_character_",
    start: cs.identStart.union("."),
    cont: cs.identCont.union("."),
  },
  comments: { line: "#" },
  strings: [strSpec('"', "'").multiline().escape(esc.backslash("hex2", "u4", "u8", "oct3"))],
  numberSuffix: p.char(cs.of("Li")),
});
