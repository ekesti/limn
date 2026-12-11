import {
  cs,
  defineLang,
  esc,
  identRule,
  lineComment,
  lit,
  p,
  rule,
  string,
  words,
} from "../dsl/index.ts";

const sshBlockKeywords = words({
  foldCase: true,
  kwd: "host match include",
});

const sshMatchCriteria = words({
  foldCase: true,
  kwd: "all canonical final exec host originalhost user localuser localnetwork tagged address group rdomain",
});

const sshConsts = words({
  foldCase: true,
  const: "yes no ask auto none any true false",
});

const sshToken = rule(p.seq("%", p.char(cs.alpha.union("%/"))).emit("esc"));

export default defineLang(
  {
    name: "ssh-config",
    aliases: ["ssh_config", "sshd_config"],
    group: "data",
    filenames: ["ssh_config", "sshd_config"],
  },
  (g) => {
    const lineStart = g.mode("lineStart");
    const hostVal = g.mode("hostVal");
    const matchVal = g.mode("matchVal");
    const optVal = g.mode("optVal");

    const dblStr = g.interpString("dblStr", {
      close: '"',
      escape: esc.backslash(),
      extraRules: [sshToken],
    });

    lineStart.skipSpaces().rules(
      lineComment("#", { atLineStart: true }),
      identRule({
        start: cs.alpha,
        cont: cs.identCont,
        table: sshBlockKeywords,
        fallback: "prop",
      })
        .atLineStart()
        .onWord("host", g.to(hostVal))
        .onWord("match", g.to(matchVal))
        .trans(g.to(optVal))
        .toRule(),
    );

    hostVal
      .skipSpaces()
      .onNewline(g.to(lineStart))
      .rules(
        lit("=", "oper"),
        lit('"', "str", { trans: g.push(dblStr) }),
        string("'", { escape: esc.none }),
        sshToken,
        lit(["*", "?", "!"], "oper"),
        rule(p.span(cs.not(cs.allWs, '"\'%=*?!'), { min: 1 }).emit("section")),
      );

    matchVal
      .skipSpaces()
      .onNewline(g.to(lineStart))
      .rules(
        lit("=", "oper"),
        lit('"', "str", { trans: g.push(dblStr) }),
        string("'", { escape: esc.none }),
        sshToken,
        lit(["*", "?", "!"], "oper"),
        rule(
          p.seq(
            p.ident(cs.alpha, cs.alpha).classify(sshMatchCriteria, "section", {
              requireHit: true,
            }),
            p.look(p.choice(p.atLimit(), p.char(cs.allWs.union("=")))),
          ),
        ),
        rule(p.span(cs.not(cs.allWs, '"\'%=*?!'), { min: 1 }).emit("section")),
      );

    optVal
      .skipSpaces()
      .onNewline(g.to(lineStart))
      .rules(
        lit("=", "oper"),
        lit('"', "str", { trans: g.push(dblStr) }),
        string("'", { escape: esc.none }),
        sshToken,
        rule(
          p.seq(
            p.span(cs.digit, { min: 1 }),
            p.look(p.choice(p.atLimit(), p.char(cs.allWs.union(",")))),
          ).emit("num"),
          { prevIn: cs.allWs.union("=,") },
        ),
        rule(
          p.seq(
            p.span(cs.alpha, { min: 1 }).classify(sshConsts, "plain", {
              requireHit: true,
            }),
            p.look(p.choice(p.atLimit(), p.char(cs.allWs.union(",")))),
          ),
          { prevIn: cs.allWs.union("=,") },
        ),
        rule(p.span(cs.not(cs.allWs, '"\'%='), { min: 1 })),
      );
  },
);
