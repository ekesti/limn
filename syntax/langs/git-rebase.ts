import {
  cs,
  defineLang,
  identRule,
  lineComment,
  p,
  rule,
  words,
} from "../dsl/index.ts";

const rebaseCmds = words({
  kwd: "pick p reword r edit e squash s fixup f exec x break b drop d label l reset t merge m update-ref u",
});

export default defineLang(
  {
    name: "git-rebase",
    aliases: ["gitrebase"],
    group: "data",
    filenames: ["git-rebase-todo"],
  },
  (g) => {
    const lineStart = g.mode("lineStart");
    const afterCmd = g.mode("afterCmd");
    const refLine = g.mode("refLine");
    const execLine = g.mode("execLine");
    const msgLine = g.mode("msgLine");

    lineStart.skipSpaces().rules(
      lineComment("#", { atLineStart: true }),
      identRule({
        start: cs.alpha,
        cont: cs.alpha.union("-"),
        table: rebaseCmds,
        requireTableHit: true,
      })
        .atLineStart()
        .onWords(["exec", "x"], g.to(execLine))
        .onWords(["label", "l", "reset", "t", "update-ref", "u"], g.to(refLine))
        .onWords(["break", "b"], g.to(msgLine))
        .trans(g.to(afterCmd))
        .toRule(),
    );

    afterCmd
      .skipSpaces()
      .onNewline(g.to(lineStart))
      .onDefault(g.toReconsume(msgLine))
      .rules(
        lineComment("#", { prevIn: cs.ws }),
        rule(
          p
            .seq(
              "-",
              p.char(cs.of("cC")),
              p.look(p.choice(p.atEol(), p.char(cs.ws))),
            )
            .emit("prop"),
        ),
        rule(
          p
            .seq(
              p.span(cs.hex, { min: 7, max: 40 }),
              p.look(p.choice(p.atEol(), p.char(cs.ws))),
            )
            .emit("num"),
          { trans: g.to(msgLine) },
        ),
      );

    refLine
      .skipSpaces()
      .onNewline(g.to(lineStart))
      .rules(
        lineComment("#", { prevIn: cs.ws }),
        rule(p.span(cs.nonSpace, { min: 1 }).emit("section"), {
          trans: g.to(msgLine),
        }),
      );

    execLine
      .skipSpaces()
      .onNewline(g.to(lineStart))
      .rules(
        rule(p.seq(p.notLook(p.char(cs.ws)), p.span(cs.not("\n"), { min: 1 }).emit("str"))),
      );

    msgLine
      .onNewline(g.to(lineStart))
      .rules(lineComment("#", { prevIn: cs.ws }));
  },
);
