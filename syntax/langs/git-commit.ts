import {
  cs,
  defineLang,
  esc,
  lineComment,
  lineSpan,
  p,
  rule,
  string,
  words,
} from "../dsl/index.ts";

const convTypes = words({
  kwd: "feat fix chore docs refactor test ci build perf style revert",
});

const trailerKeys = words({
  foldCase: true,
  prop: "signed-off-by co-authored-by reviewed-by acked-by tested-by reported-by suggested-by helped-by fixes closes resolves refs see-also change-id",
});

const gitStatusFirst = words({
  ins: "new",
  del: "deleted",
  kwd: "modified renamed copied typechange",
  err: "both",
});

const gitBreakingFirst = words({
  kwd: "BREAKING BREAKING-CHANGE",
});

const diffHeaderWord = words({
  section: "diff index new deleted old rename copy similarity Binary",
});

const issueRef = rule(
  p.seq("#", p.span(cs.digit, { min: 1 })).emit("num"),
  { prevNot: cs.identCont },
);

const inlineCode = string("`", { escape: esc.none });

export default defineLang(
  {
    name: "git-commit",
    aliases: ["gitcommit"],
    group: "data",
    filenames: ["commit_editmsg", "merge_msg", "squash_msg", "tag_editmsg"],
  },
  (g) => {
    const subject = g.mode("subject");
    const body = g.mode("body");
    const trailerVal = g.mode("trailerVal");
    const diffSection = g.mode("diffSection");

    const scissorsRule = rule(
      p
        .seq(
          "#",
          p.span(cs.ws),
          p.span(cs.of("-"), { min: 4 }),
          " ",
          ">",
          "8",
          " ",
          p.span(cs.of("-"), { min: 4 }),
          p.span(cs.not("\n")),
        )
        .emit("section"),
      { atLineStart: true, trans: g.to(diffSection) },
    );

    const statusLine = rule(
      p.seq(
        p.lit("#").emit("cmnt"),
        p.span(cs.ws, { min: 1 }),
        p.classifySpan(
          (key) =>
            p.seq(
              key(p.ident(cs.lower, cs.lower)),
              p.opt(p.seq(" ", p.ident(cs.lower, cs.lower))),
              ":",
            ),
          gitStatusFirst,
          "plain",
          { requireHit: true },
        ),
        p.span(cs.ws),
        p.span(cs.not("\n")).emit("str"),
      ),
      { atLineStart: true },
    );

    const commentRules = [
      scissorsRule,
      statusLine,
      lineComment("#", { atLineStart: true }),
    ] as const;

    subject.onNewline(g.to(body)).rules(
      ...commentRules,
      rule(
        p.seq(
          p.ident(cs.lower, cs.lower).classify(convTypes, "plain", {
            requireHit: true,
          }),
          p.opt(
            p.seq(
              p.lit("(").emit("punct"),
              p.span(cs.not(")\n"), { min: 1 }).emit("section"),
              p.lit(")").emit("punct"),
            ),
          ),
          p.opt(p.lit("!").emit("oper")),
          p.lit(":").emit("punct"),
          p.look(p.choice(p.atEol(), " ")),
        ),
        { atLineStart: true },
      ),
      issueRef,
      inlineCode,
    );

    body.rules(
      ...commentRules,
      rule(
        p.seq(
          p.classifySpan(
            (key) =>
              p.seq(
                key(p.ident(cs.upper, cs.upper.union("-"))),
                p.opt(p.seq(" ", p.ident(cs.upper, cs.upper))),
              ),
            gitBreakingFirst,
            "plain",
            { requireHit: true },
          ),
          p.lit(":").emit("punct"),
        ),
        { atLineStart: true },
      ),
      rule(
        p.seq(
          p.ident(cs.alpha, cs.hyphenIdent).classify(trailerKeys, "plain", {
            requireHit: true,
          }),
          p.lit(":").emit("punct"),
          p.look(p.choice(p.atEol(), " ")),
        ),
        { atLineStart: true, trans: g.to(trailerVal) },
      ),
      issueRef,
      inlineCode,
    );

    trailerVal.onNewline(g.to(body)).rules(
      rule(p.seq("<", p.span(cs.not(">\n"), { min: 1 }), ">").emit("str")),
      issueRef,
    );

    diffSection.rules(
      lineComment("#", { atLineStart: true }),
      rule(
        p.classifySpan(
          (key) => p.seq(key(p.ident(cs.alpha, cs.alpha)), " ", p.span(cs.not("\n"))),
          diffHeaderWord,
          "plain",
          { requireHit: true },
        ),
        { atLineStart: true },
      ),
      rule(
        p.seq(p.span(cs.of("-"), { min: 3, max: 3 }), " ", p.span(cs.not("\n"))).emit("section"),
        { atLineStart: true },
      ),
      rule(
        p.seq(p.span(cs.of("+"), { min: 3, max: 3 }), " ", p.span(cs.not("\n"))).emit("section"),
        { atLineStart: true },
      ),
      rule(
        p.seq(
          p
            .seq(
              p.span(cs.of("@"), { min: 2 }),
              " ",
              p.span(cs.not("@\n"), { min: 1 }),
              p.span(cs.of("@"), { min: 2 }),
            )
            .emit("kwd"),
          p.span(cs.not("\n")).emit("cmnt"),
        ),
        { atLineStart: true },
      ),
      lineSpan("+", "ins", { atLineStart: true }),
      lineSpan("-", "del", { atLineStart: true }),
    );
  },
);
