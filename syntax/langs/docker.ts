import { cs, defineLang, ident, lineComment, lit, p, rule, words } from "../dsl/index.ts";

const dockerCmds = words({
  foldCase: true,
  kwd: "add arg cmd copy entrypoint env expose from healthcheck label maintainer onbuild run shell stopsignal user volume workdir",
});

const contNL = p.seq("\\", p.opt("\r"), "\n");
const restOfContLine = p.seq(
  p.notLook(p.char(cs.ws)),
  p.repeat(p.choice(contNL, p.span(cs.not("\\\n"), { min: 1 }), "\\"), 1),
);
const dockerFlagRule = rule(p.seq("--", p.span(cs.not(" \t\n\r\\"))).embed("bash-args"));
const dockerDelimWord = p.span(cs.not(" \t\n\r'\"\\;|&<>()"), { min: 1, max: 32 });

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

    const dockerHeredocs = (bodyEmbed?: string) =>
      ([true, false] as const).map((stripTabs) =>
        rule(
          p.heredoc({
            open: stripTabs ? "<<-" : "<<",
            openKind: "oper",
            strip: stripTabs ? "tab" : undefined,
            delim: (cap) =>
              p.choice(
                p.seq("'", p.look(p.char(cs.identStart)), cap(dockerDelimWord), "'"),
                p.seq('"', p.look(p.char(cs.identStart)), cap(dockerDelimWord), '"'),
                p.seq(p.look(p.char(cs.identStart)), cap(dockerDelimWord)),
              ),
            delimKind: "kwd",
            restOfLine: p.span(cs.not("\n")).embed("bash-args"),
            bodyKind: bodyEmbed ? "plain" : "str",
            bodyEmbed,
          }),
          { trans: g.to(root) },
        ),
      );

    const contRule = lit(["\\\r\n", "\\\n"], "plain");
    const bashRestRule = rule(restOfContLine.embed("bash"), { trans: g.to(root) });
    const argRestRule = rule(restOfContLine.embed("bash-args"), { trans: g.to(root) });

    root
      .skipSpaces()
      .onNewline(g.to(root))
      .onDefault(g.toReconsume(plainLine))
      .rules(
        lineComment("#"),
        contRule,
        ident({
          table: dockerCmds,
          kindTrans: { kind: "kwd", trans: g.to(argLine) },
          wordTrans: [
            { word: "from", trans: g.to(fromLine) },
            { word: "healthcheck", trans: g.to(hcLine) },
            { word: "onbuild", trans: g.stay() },
            { word: "run", trans: g.to(runLine) },
            { word: "copy", trans: g.to(copyLine) },
            { word: "cmd", trans: g.to(bashLine) },
            { word: "entrypoint", trans: g.to(bashLine) },
          ],
          trans: g.to(plainLine),
        }),
      );

    plainLine.onNewline(g.to(root)).rules(contRule);

    argLine.skipSpaces().onNewline(g.to(root)).rules(argRestRule);

    bashLine
      .skipSpaces()
      .onNewline(g.to(root))
      .rules(contRule, dockerFlagRule, bashRestRule);

    runLine
      .skipSpaces()
      .onNewline(g.to(root))
      .rules(contRule, dockerFlagRule, ...dockerHeredocs("bash"), bashRestRule);

    copyLine
      .skipSpaces()
      .onNewline(g.to(root))
      .rules(contRule, dockerFlagRule, ...dockerHeredocs(), argRestRule);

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
        rule(p.span(cs.not(" \t#\n\r"), { min: 1 }).emit("type"), {
          trans: g.to(fromAfterStage),
        }),
      );

    fromAfterStage
      .skipSpaces()
      .onNewline(g.to(root))
      .rules(lineComment("#", { prevIn: cs.ws }), contRule);
  },
);
