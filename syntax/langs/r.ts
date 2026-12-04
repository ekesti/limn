import { esc, codeLang, cs, hexFloat, p, rule, string } from "../dsl/index.ts";

export default codeLang({
  name: "r",
  group: "scripting",
  extensions: ["r"],
  afterDot: false,
  rules: [
    hexFloat(),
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
    string("`", { escape: esc.skip, emit: "plain" }),
    // Infix operators (%in%, %>%, %*%, %%, %/%)
    rule(p.seq("%", p.span(cs.not("% \t\r\n")), "%").emit("oper")),
  ],
  words: {
    keywords:
      "break else for function if in next repeat return while library require source stop warning message",
    types:
      "character complex factor integer list logical matrix numeric vector",
    constants:
      "TRUE FALSE NULL NA NaN Inf NA_integer_ NA_real_ NA_complex_ NA_character_",
  },
  comments: { line: "#" },
  strings: [
    { quote: '"', multiline: true, escape: esc.backslash("hex2", "u4", "u8", "oct3") },
    { quote: "'", multiline: true, escape: esc.backslash("hex2", "u4", "u8", "oct3") },
  ],
  numberSuffix: p.char(cs.of("Li")),
});
