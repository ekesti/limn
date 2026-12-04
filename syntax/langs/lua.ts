import { esc, codeLang, cs, hexFloat, p, rule } from "../dsl/index.ts";

export default codeLang({
  name: "lua",
  group: "scripting",
  extensions: ["lua"],
  rules: [
    hexFloat(),
    rule(
      p
        .delimited({
          open: "--[",
          capture: p.span(cs.of("=")),
          openAfter: "[",
          closePre: "]",
          closePost: "]",
        })
        .emit("cmnt"),
    ),
    rule(
      p
        .delimited({
          open: "[",
          capture: p.span(cs.of("=")),
          openAfter: "[",
          closePre: "]",
          closePost: "]",
        })
        .emit("str"),
    ),
  ],
  words: {
    keywords:
      "and break do else elseif end for function goto if in local not or repeat return then until while",
    constants: "true false nil",
    // Lua unparenthesized calls: `f"str"`, `f'str'`, `f[[str]]`, `f[=[str]=]`, `f{...}` (root + afterDot).
    callChecks: [
      {
        when: "onFallback",
        match: p.choice(
          p.char(cs.of(`"'{`)),
          p.seq("[", p.span(cs.of("=")), "["),
        ),
        emit: "func",
      },
    ],
  },
  comments: { line: "--" },
  strings: [
    { quote: '"', escape: esc.backslash("hex2", "uBrace") },
    { quote: "'", escape: esc.backslash("hex2", "uBrace") },
  ],
});
