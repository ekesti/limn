import { cs, defineLang, lineComment, lit, p, rule } from "../dsl/index.ts";

const globBracketPat = p
  .limit(
    256,
    p.seq(
      "[",
      p.opt(p.char(cs.of("!^"))),
      p.opt("]"),
      p.repeat(
        p.choice(
          p.seq("[:", p.span(cs.alpha, { min: 1 }), ":]"),
          p.seq("\\", p.notLook(p.char(cs.nl)), p.anyUtf8()),
          p.span(cs.not("]\\[\r\n"), { min: 1 }),
          "[",
        ),
      ),
      "]",
    ),
  )
  .emit("oper");

const OWNER_HANDLE_START = cs.alnum.union("_");
const OWNER_HANDLE_CONT = cs.alnum.union("_-./");
const EMAIL_LOCAL = cs.alnum.union("._%+-");
const EMAIL_LABEL = cs.alnum.union("-");

export default defineLang(
  {
    name: "codeowners",
    group: "data",
    filenames: ["codeowners"],
  },
  (g) => {
    const lineStart = g.mode("lineStart");
    const pat = g.mode("pat");
    const owners = g.mode("owners");

    lineStart
      .skipSpaces()
      .onNewline(g.to(lineStart))
      .onDefault(g.toReconsume(pat))
      .rules(
        lineComment("#", { atLineStart: true }),
        // GitLab section header: `[Section Name]`, `^[Optional Section]`, `[Section][2] @default-owner`
        rule(
          p.seq(
            p.opt(p.lit("^").emit("oper")),
            p.lit("[").emit("punct"),
            p.span(cs.not("]\r\n"), { min: 1 }).emit("section"),
            p.lit("]").emit("punct"),
            p.opt(
              p.seq(
                p.lit("[").emit("punct"),
                p.span(cs.digit, { min: 1 }).emit("num"),
                p.lit("]").emit("punct"),
              ),
            ),
            p.look(p.choice(p.atEol(), p.char(cs.ws))),
          ),
          { atLineStart: true, trans: g.to(owners) },
        ),
        lit("!", "oper", { atLineStart: true, trans: g.to(pat) }),
      );

    pat
      .onNewline(g.to(lineStart))
      .rules(
        rule(p.span(cs.ws, { min: 1 }), { trans: g.to(owners) }),
        rule(p.seq("\\", p.notLook(p.char(cs.nl)), p.anyUtf8()).emit("esc")),
        rule(globBracketPat),
        lit(["**", "*", "?"], "oper"),
        lit("/", "punct"),
      );

    owners
      .skipSpaces()
      .onNewline(g.to(lineStart))
      .rules(
        lineComment("#", { prevIn: cs.ws }),
        rule(
          p
            .seq("@", p.opt("@"), p.char(OWNER_HANDLE_START), p.span(OWNER_HANDLE_CONT))
            .emit("var"),
        ),
        rule(
          p
            .seq(
              p.span(EMAIL_LOCAL, { min: 1 }),
              "@",
              p.span(EMAIL_LABEL, { min: 1 }),
              p.repeat(p.seq(".", p.span(EMAIL_LABEL, { min: 1 })), 1),
            )
            .emit("var"),
        ),
      );
  },
);
