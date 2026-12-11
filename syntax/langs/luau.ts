import { codeLang, cs, esc, hexFloat, lit, p, rule, strSpec } from "../dsl/index.ts";

const luauEscExtra = [
  rule(p.seq("\\z", p.span(cs.allWs)).emit("esc")),
  rule(p.seq("\\", p.span(cs.digit, { min: 1, max: 3 })).emit("esc")),
] as const;

export default codeLang({
  name: "luau",
  group: "scripting",
  extensions: ["luau"],
  rules: (g) => {
    const luauFnHead = g.mode("luauFnHead");
    const luauIdentPat = p.seq(p.char(cs.identStart), p.span(cs.identCont));
    luauFnHead
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        rule(p.seq("--", p.span(cs.not("\n"))).emit("cmnt")),
        lit([".", ":"], "punct"),
        rule(p.seq(luauIdentPat.emit("var"), p.look(p.seq(p.span(cs.ws), p.choice(".", ":"))))),
        rule(luauIdentPat.emit("func"), { trans: g.pop() }),
      );
    return [
      rule(p.seq(p.lit("function").emit("kwd"), p.notLook(p.char(cs.identCont))), {
        prevNot: cs.identCont,
        trans: g.push(luauFnHead),
      }),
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
    ];
  },
  words: {
    keywords:
      "and break continue do else elseif end export for function if in local not or repeat return then type typeof until while",
    types: "any boolean buffer never number string thread unknown userdata vector",
    constants: "true false nil",
    typeAliasAfter: "type",
    typeParams: "<>",
    typeBinOps: ["|", "&"],
    typeAfterArrow: true,
    callChecks: [
      {
        when: "onFallback",
        match: p.choice(
          p.char(cs.of(`"'\`{`)),
          p.seq("[", p.span(cs.of("=")), "["),
        ),
        emit: "func",
      },
    ],
  },
  comments: { line: "--" },
  strings: [
    strSpec('"', "'").escape(esc.backslash("hex2", "uBrace")).extraRules(luauEscExtra),
    strSpec("`")
      .escape(esc.backslash("hex2", "uBrace"))
      .interp({ open: "{", pairOpen: "{", pairClose: "}", outerClose: "}" })
      .extraRules(luauEscExtra),
  ],
});
