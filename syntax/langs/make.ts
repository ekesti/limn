import {
  balancedRule,
  cs,
  defineLang,
  ident,
  lineComment,
  lit,
  p,
  rule,
  words,
} from "../dsl/index.ts";

const makeKwds = words({
  kwd: "define endef else endif export ifdef ifeq ifndef ifneq include override sinclude unexport vpath .PHONY",
});

export default defineLang(
  {
    name: "make",
    aliases: ["makefile", "mk"],
    group: "shell",
    filenames: ["makefile", "gnumakefile"],
  },
  (g) => {
    const lineStart = g.mode("lineStart");
    const rest = g.mode("rest");
    const targetRest = g.mode("targetRest");
    const makeIdentSet = cs.identCont.union(".-");
    const recipeBody = p.repeat(
      p.choice(p.seq("\\", p.newline()), p.span(cs.not("\\\n"), { min: 1 }), "\\"),
    );

    lineStart
      .onNewline(g.to(lineStart))
      .onDefault(g.toReconsume(rest))
      .rules(
        rule(p.seq("\t", recipeBody.embed("bash-make")), {
          atLineStart: true,
        }),
        lit(" ", "plain"),
        lineComment("#"),
        ident({
          start: makeIdentSet,
          cont: makeIdentSet,
          table: makeKwds,
          requireTableHit: true,
          trans: g.to(rest),
        }),
        rule(
          p.seq(
            p.notLook(p.char(cs.ws.union("#"))),
            p.span(cs.not(cs.nl, ":=+?!"), { min: 1 }).emit("var", { trimRight: true }),
            p.choice("::=", ":=", "+=", "?=", "!=", "=").emit("oper"),
          ),
          { trans: g.to(rest) },
        ),
        rule(
          p.seq(
            p.notLook(p.char(cs.ws.union("#"))),
            p.span(cs.not(cs.nl, ":="), { min: 1 }).emit("section"),
            p.lit(":").emit("punct"),
            p.notLook("="),
          ),
          { trans: g.to(targetRest) },
        ),
      );

    const restRules = [
      lineComment("#"),
      balancedRule("$(", ")", "var"),
      balancedRule("${", "}", "var"),
    ] as const;

    rest.onNewline(g.to(lineStart)).rules(...restRules);

    targetRest.onNewline(g.to(lineStart)).rules(
      rule(p.seq(p.lit(";").emit("punct"), recipeBody.embed("bash-make")), {
        trans: g.to(lineStart),
      }),
      ...restRules,
    );
  },
);
