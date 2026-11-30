import { cs, defineLang, p, rule, words } from "../dsl/index.ts";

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
    g.mode("root").rules(
      rule(
        p.seq(
          p.notLook("\n"),
          p.lineCont(
            "\\",
            p.seq(
              p.span(cs.ws),
              p.choice(
                p.seq("#", p.toLimit()).emit("cmnt", { todo: true }),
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
                            p.char(cs.not("\n#")),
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
                      p.opt(p.seq("#", p.toLimit()).emit("cmnt", { todo: true })),
                      p.toLimit(),
                    ),
                    p.toLimit().embed("bash-args"),
                  ),
                ),
                p.seq(
                  cmdWord.inTable(bashCmds).emit("kwd"),
                  p.span(cs.ws),
                  p.toLimit().embed("bash"),
                ),
                p.seq(
                  cmdWord.inTable(argCmds).emit("kwd"),
                  p.span(cs.ws),
                  p.toLimit().embed("bash-args"),
                ),
                p.toLimit(),
              ),
            ),
          ),
        ),
        { atLineStart: true },
      ),
    );
  },
);
