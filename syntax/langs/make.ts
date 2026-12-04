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
    const makeIdentSet = cs.identCont.union(".-");

    lineStart
      .onNewline(g.to(lineStart))
      .onDefault(g.toReconsume(rest))
      .rules(
        rule(p.seq("\t", p.span(cs.not("\n")).embed("bash-make")), {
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
          { trans: g.to(rest) },
        ),
      );

    rest
      .onNewline(g.to(lineStart))
      .rules(
        lineComment("#"),
        balancedRule("$(", ")", "var"),
        balancedRule("${", "}", "var"),
      );
  },
);
