import { codeLang, cs, esc, hexFloat, lit, p, rule, strSpec } from "../dsl/index.ts";

export default codeLang({
  name: "lua",
  group: "scripting",
  extensions: ["lua"],
  rules: [
    hexFloat(),
    lit("#", "oper"),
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
    strSpec('"', "'")
      .escape(esc.backslash("hex2", "uBrace"))
      .extraRules([
        rule(p.seq("\\z", p.span(cs.allWs)).emit("esc")),
        rule(p.seq("\\", p.span(cs.digit, { min: 1, max: 3 })).emit("esc")),
      ]),
  ],
});
