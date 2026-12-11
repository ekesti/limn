import { codeLang, cs, esc, lit, p, rule, strSpec } from "../dsl/index.ts";

export default codeLang({
  name: "jsonnet",
  aliases: ["libsonnet"],
  group: "data",
  extensions: ["jsonnet", "libsonnet"],
  rules: (g) => {
    const textBlock = g
      .mode("textBlock")
      .defaultKind("str")
      .onNewline(g.stay())
      .rules(
        rule(p.seq(p.span(cs.ws), p.span(cs.of("|"), { min: 3, max: 3 })).emit("str"), {
          atLineStart: true,
          trans: g.pop(),
        }),
      );

    return [
      rule(
        p.seq(
          p.seq(p.span(cs.of("|"), { min: 3, max: 3 }), p.opt("-")).emit("str"),
          p.span(cs.ws),
          p.look(p.char(cs.nl)),
        ),
        { trans: g.push(textBlock) },
      ),
      lit(["+:::", "+::", ":::", "+:", "::"], "oper"),
    ];
  },
  words: {
    keywords:
      "assert else error for function if import importbin importstr in local self super tailstrict then",
    constants: "true false null",
    checks: [
      {
        when: "onFallback",
        match: p.seq(p.opt("+"), ":"),
        emit: "prop",
      },
    ],
  },
  comments: { line: ["//", "#"], block: ["/*", "*/"] },
  strings: [
    strSpec('"', "'").prefix("@").multiline().escape(esc.doubled),
    strSpec('"', "'").multiline().escape(esc.backslash("u4")),
  ],
});
