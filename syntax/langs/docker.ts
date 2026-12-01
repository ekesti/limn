import { COMMENT_TODO_WORDS, cs, defineLang, p, rule, words } from "../dsl/index.ts";

const bashCmds = words({ foldCase: true, kwd: "run cmd entrypoint" });
const argCmds = words({
  foldCase: true,
  kwd: "add arg copy env expose from healthcheck label maintainer onbuild shell stopsignal user volume workdir",
});

export default defineLang(
  {
    name: "docker",
    aliases: ["dockerfile"],
    group: "shell",
    filenames: ["dockerfile"],
  },
  (g) => {
    const cmdWord = p.span(cs.identCont, { min: 1 });
    const restOfContLine = p.repeat(
      p.choice(
        p.seq("\\", p.opt("\r"), "\n"),
        p.span(cs.not("\\\n"), { min: 1 }),
        "\\",
      ),
    );
    const dockerDelimWord = p.span(cs.not(" \t\n\r'\"\\;|&<>()"), {
      min: 1,
      max: 32,
    });
    const dockerHeredocRules = (cmd: string, bodyEmbed?: string) =>
      ([true, false] as const).map((stripTabs) =>
        rule(
          p.seq(
            p.notLook("\n"),
            p.span(cs.ws),
            p.seq(p.litFold(cmd), p.notLook(p.char(cs.identCont))).emit("kwd"),
            p.repeat(p.seq(p.span(cs.ws, { min: 1 }), "--", p.span(cs.not(" \t\n\r")))).embed("bash-args"),
            p.span(cs.ws, { min: 1 }),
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
          ),
          { atLineStart: true },
        ),
      );
    g.mode("root").rules(
      ...dockerHeredocRules("run", "bash"),
      ...dockerHeredocRules("copy"),
      rule(
        p.seq(
          p.notLook("\n"),
          p.span(cs.ws),
          p.choice(
            p.seq("#", p.span(cs.not("\n"))).emit("cmnt", { words: COMMENT_TODO_WORDS }),
            p.seq(
              p.seq(p.litFold("from"), p.notLook(p.char(cs.identCont))).emit("kwd"),
              p.span(cs.ws),
              p.choice(
                p.seq(
                  p
                    .repeat(
                      p.seq(
                        p.notLook(
                          p.seq(
                            p.span(cs.ws, { min: 1 }),
                            p.litFold("as"),
                            p.spaceOrEof(),
                          ),
                        ),
                        p.choice(p.seq("\\", p.opt("\r"), "\n"), p.char(cs.not("\n#"))),
                      ),
                      1,
                    )
                    .embed("bash-args"),
                  p.span(cs.ws, { min: 1 }),
                  p.litFold("as").emit("kwd"),
                  p.opt(
                    p.seq(
                      p.span(cs.ws, { min: 1 }),
                      p.span(cs.not(" \t#\n\r"), { min: 1 }).emit("type"),
                    ),
                  ),
                  p.span(cs.ws),
                  p.opt(p.seq("#", p.span(cs.not("\n"))).emit("cmnt", { words: COMMENT_TODO_WORDS })),
                  restOfContLine,
                ),
                restOfContLine.embed("bash-args"),
              ),
            ),
            p.seq(
              p.seq(p.litFold("healthcheck"), p.notLook(p.char(cs.identCont))).emit("kwd"),
              p.span(cs.ws),
              p.choice(
                p.seq(p.litFold("none").emit("kwd"), p.spaceOrEof(), restOfContLine),
                p.seq(
                  p
                    .repeat(
                      p.seq(
                        "--",
                        p.span(cs.not(" \t\n\r\\")),
                        p.repeat(p.choice(p.span(cs.ws, { min: 1 }), p.seq("\\", p.opt("\r"), "\n"))),
                      ),
                    )
                    .embed("bash-args"),
                  p.litFold("cmd").emit("kwd"),
                  p.spaceOrEof(),
                  p.span(cs.ws),
                  restOfContLine.embed("bash"),
                ),
                restOfContLine.embed("bash-args"),
              ),
            ),
            p.seq(
              p.seq(p.litFold("onbuild"), p.notLook(p.char(cs.identCont))).emit("kwd"),
              p.span(cs.ws, { min: 1 }),
              restOfContLine.embed("docker"),
            ),
            p.seq(
              cmdWord.classify(bashCmds, "plain", { requireHit: true }),
              p.span(cs.ws),
              p
                .repeat(
                  p.seq(
                    "--",
                    p.span(cs.not(" \t\n\r\\")),
                    p.repeat(p.choice(p.span(cs.ws, { min: 1 }), p.seq("\\", p.opt("\r"), "\n"))),
                  ),
                )
                .embed("bash-args"),
              restOfContLine.embed("bash"),
            ),
            p.seq(
              cmdWord.classify(argCmds, "plain", { requireHit: true }),
              p.span(cs.ws),
              restOfContLine.embed("bash-args"),
            ),
            restOfContLine,
          ),
        ),
        { atLineStart: true },
      ),
    );
  },
);
