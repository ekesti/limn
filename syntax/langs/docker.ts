import { cs, defineLang, heredoc, identRule, lineComment, lit, p, rule, words } from "../dsl/index.ts";

const dockerCmds = words({
  foldCase: true,
  kwd: "add arg cmd copy entrypoint env expose from healthcheck label maintainer onbuild run shell stopsignal user volume workdir",
});

const contNL = p.seq(
  "\\",
  p.newline(),
  p.repeat(p.seq(p.span(cs.ws), "#", p.span(cs.not("\n")), p.newline())),
);
const restOfContLine = p.seq(
  p.notLook(p.char(cs.ws)),
  p.repeat(p.choice(contNL, p.span(cs.not("\\\n"), { min: 1 }), "\\"), 1),
);
const jsonExecRest = p.seq(
  p.look(p.seq("[", p.span(cs.ws), p.opt(p.seq(contNL, p.span(cs.ws))), p.choice('"', "]"))),
  restOfContLine,
);
const dockerFlagRule = rule(p.seq("--", p.span(cs.not(cs.allWs, "\\"))).embed("bash-args"));
const dockerDelimWord = p.span(cs.not(cs.allWs, "'\"\\;|&<>()"), { min: 1, max: 32 });
const bashPrefixBeforeHeredoc = p.seq(
  p.notLook(p.char(cs.ws)),
  p.repeat(
    p.choice(
      p.seq('"', p.repeat(p.choice(p.seq("\\", p.char(cs.not("\n"))), p.span(cs.not('"\\\n'), { min: 1 }))), p.opt('"')),
      p.seq("'", p.span(cs.not("'\n")), p.opt("'")),
      contNL,
      p.seq(p.notLook("<<"), p.char(cs.not("\n\"'"))),
    ),
    1,
  ),
);

export default defineLang(
  {
    name: "docker",
    aliases: ["dockerfile"],
    group: "shell",
    filenames: ["dockerfile"],
  },
  (g) => {
    const root = g.mode("root");
    const plainLine = g.mode("plainLine");
    const argLine = g.mode("argLine");
    const bashLine = g.mode("bashLine");
    const runLine = g.mode("runLine");
    const copyLine = g.mode("copyLine");
    const hcLine = g.mode("hcLine");
    const fromLine = g.mode("fromLine");
    const fromStage = g.mode("fromStage");
    const fromAfterStage = g.mode("fromAfterStage");

    const dockerDoc = heredoc()
      .delim((cap) =>
        p.choice(
          p.seq("'", p.look(p.char(cs.identStart)), cap(dockerDelimWord), "'"),
          p.seq('"', p.look(p.char(cs.identStart)), cap(dockerDelimWord), '"'),
          p.seq(p.look(p.char(cs.identStart)), cap(dockerDelimWord)),
        ),
      )
      .restOfLine(p.span(cs.not("\n")).embed("bash-args"));

    const dockerHeredocs = (bodyEmbed?: string) => {
      const base = bodyEmbed ? dockerDoc.bodyEmbed(bodyEmbed) : dockerDoc;
      return [
        base.open("<<-", { strip: "tab" }).toRule({ trans: g.to(root) }),
        base.open("<<").toRule({ trans: g.to(root) }),
      ];
    };

    const contRule = lit(["\\\r\n", "\\\n"], "plain");
    const jsonRestRule = rule(jsonExecRest.embed("json"), { trans: g.to(root) });
    const rawBashDoc = heredoc()
      .delim((cap) =>
        p.choice(
          p.seq("'", p.look(p.char(cs.identStart)), cap(dockerDelimWord), "'"),
          p.seq('"', p.look(p.char(cs.identStart)), cap(dockerDelimWord), '"'),
          p.seq("\\", p.look(p.char(cs.identStart)), cap(dockerDelimWord)),
          p.seq(p.look(p.char(cs.identStart)), cap(dockerDelimWord)),
        ),
      )
      .restOfLine(p.span(cs.not("\n")));
    const bashHeredocRestRules = [
      rule(p.seq(bashPrefixBeforeHeredoc, rawBashDoc.open("<<-", { strip: "tab" })).embed("bash"), {
        trans: g.to(root),
      }),
      rule(p.seq(bashPrefixBeforeHeredoc, rawBashDoc.open("<<")).embed("bash"), {
        trans: g.to(root),
      }),
    ];
    const bashRestRule = rule(restOfContLine.embed("bash"), { trans: g.to(root) });
    const argRestRule = rule(restOfContLine.embed("bash-args"), { trans: g.to(root) });

    root
      .skipSpaces()
      .onNewline(g.to(root))
      .onDefault(g.toReconsume(plainLine))
      .rules(
        lineComment("#"),
        contRule,
        identRule({ table: dockerCmds })
          .onKind("kwd", g.to(argLine))
          .onWord("from", g.to(fromLine))
          .onWord("healthcheck", g.to(hcLine))
          .onWord("onbuild", g.stay())
          .onWord("run", g.to(runLine))
          .onWord("copy", g.to(copyLine))
          .onWords(["cmd", "entrypoint"], g.to(bashLine))
          .trans(g.to(plainLine)),
      );

    plainLine.onNewline(g.to(root)).rules(contRule);

    argLine.skipSpaces().onNewline(g.to(root)).rules(jsonRestRule, argRestRule);

    bashLine
      .skipSpaces()
      .onNewline(g.to(root))
      .rules(contRule, dockerFlagRule, jsonRestRule, ...bashHeredocRestRules, bashRestRule);

    runLine
      .skipSpaces()
      .onNewline(g.to(root))
      .rules(
        contRule,
        dockerFlagRule,
        jsonRestRule,
        ...dockerHeredocs("bash"),
        ...bashHeredocRestRules,
        bashRestRule,
      );

    copyLine
      .skipSpaces()
      .onNewline(g.to(root))
      .rules(contRule, dockerFlagRule, jsonRestRule, ...dockerHeredocs(), argRestRule);

    hcLine
      .skipSpaces()
      .onNewline(g.to(root))
      .rules(
        contRule,
        dockerFlagRule,
        lit("none", "kwd", { foldCase: true, requireSpaceAfter: true, trans: g.to(plainLine) }),
        lit("cmd", "kwd", { foldCase: true, requireSpaceAfter: true, trans: g.to(bashLine) }),
        argRestRule,
      );

    fromLine
      .skipSpaces()
      .onNewline(g.to(root))
      .rules(
        lineComment("#", { prevIn: cs.ws }),
        contRule,
        lit("as", "kwd", { foldCase: true, requireSpaceAfter: true, trans: g.to(fromStage) }),
        rule(
          p
            .repeat(
              p.seq(
                p.notLook(
                  p.seq(
                    p.span(cs.ws, { min: 1 }),
                    p.choice("#", p.seq(p.litFold("as"), p.spaceOrEof())),
                  ),
                ),
                p.choice(contNL, p.char(cs.not("\n"))),
              ),
              1,
            )
            .embed("bash-args"),
        ),
      );

    fromStage
      .skipSpaces()
      .onNewline(g.to(root))
      .onDefault(g.toReconsume(fromAfterStage))
      .rules(
        rule(p.span(cs.not(cs.allWs, "#"), { min: 1 }).emit("type"), {
          trans: g.to(fromAfterStage),
        }),
      );

    fromAfterStage
      .skipSpaces()
      .onNewline(g.to(root))
      .rules(lineComment("#", { prevIn: cs.ws }), contRule);
  },
);
