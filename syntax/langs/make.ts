import {
  cs,
  defineLang,
  ident,
  identRule,
  lineComment,
  lit,
  p,
  rule,
  words,
} from "../dsl/index.ts";

const makeKwds = words({
  kwd: "define endef else endif export ifdef ifeq ifndef ifneq include override sinclude undefine unexport vpath .PHONY",
});

const makeVarDeclKwds = words({
  kwd: "define export override undefine unexport",
});

const makeFuncs = words({
  func: "abspath addprefix addsuffix and basename call dir error eval file filter filter-out findstring firstword flavor foreach guile if info intcmp join lastword let notdir or origin patsubst realpath shell sort strip subst suffix value warning wildcard word wordlist words",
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
    const varDecl = g.mode("varDecl");
    const expHeadParen = g.mode("expHeadParen");
    const expArgsParen = g.mode("expArgsParen");
    const expHeadBrace = g.mode("expHeadBrace");
    const expArgsBrace = g.mode("expArgsBrace");

    const makeIdentSet = cs.identCont.union(".-");
    const recipeBody = p.repeat(
      p.choice(p.seq("\\", p.newline()), p.span(cs.not("\\\n"), { min: 1 }), "\\"),
    );

    const dollarRules = [
      lit("$$", "plain"),
      lit("$(", "punct", { trans: g.push(expHeadParen) }),
      lit("${", "punct", { trans: g.push(expHeadBrace) }),
      rule(p.seq("$", p.char(cs.of("@<^*?+|"))).emit("var")),
    ] as const;

    const wireExpansion = (
      head: ReturnType<typeof g.mode>,
      args: ReturnType<typeof g.mode>,
      open: string,
      close: string,
    ) => {
      head.rules(
        lit(close, "punct", { trans: g.pop() }),
        ...dollarRules,
        lit(":", "punct", { trans: g.to(args) }),
        lit([" ", "\t"], "plain", { trans: g.to(args) }),
        identRule({
          start: cs.alpha,
          cont: cs.identCont.union("-"),
          table: makeFuncs,
          fallback: "var",
        })
          .onTableHit(p.choice(p.char(cs.not(cs.ws)), p.atEol()), "var", { noSpace: true })
          .onKind("func", g.to(args))
          .toRule(),
        rule(p.span(cs.not(cs.allWs, "()$:{},"), { min: 1 }).emit("var")),
      );
      args.rules(
        lit(close, "punct", { trans: g.pop() }),
        ...dollarRules,
        lit(open, "punct", { trans: g.push(args) }),
        lit([",", ":"], "punct"),
        lit(["%", "="], "oper"),
      );
    };

    wireExpansion(expHeadParen, expArgsParen, "(", ")");
    wireExpansion(expHeadBrace, expArgsBrace, "{", "}");

    varDecl
      .skipSpaces()
      .onNewline(g.to(lineStart))
      .onDefault(g.toReconsume(rest))
      .rules(
        lineComment("#"),
        lit(["::=", ":=", "+=", "?=", "!=", "="], "oper", { trans: g.to(rest) }),
        ident({
          start: makeIdentSet,
          cont: makeIdentSet,
          table: makeVarDeclKwds,
          fallback: "var",
        }),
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
        identRule({
          start: makeIdentSet,
          cont: makeIdentSet,
          table: makeKwds,
          requireTableHit: true,
        })
          .onWords(["define", "export", "override", "undefine", "unexport"], g.to(varDecl))
          .trans(g.to(rest))
          .toRule(),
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

    const restRules = [lineComment("#"), ...dollarRules] as const;

    rest.onNewline(g.to(lineStart)).rules(...restRules);

    targetRest.onNewline(g.to(lineStart)).rules(
      rule(p.seq(p.lit(";").emit("punct"), recipeBody.embed("bash-make")), {
        trans: g.to(lineStart),
      }),
      ...restRules,
    );
  },
);
