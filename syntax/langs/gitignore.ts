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

export default defineLang(
  {
    name: "gitignore",
    aliases: [
      "ignore",
      "dockerignore",
      "npmignore",
      "prettierignore",
      "eslintignore",
      "stylelintignore",
      "containerignore",
      "hgignore",
    ],
    group: "data",
    filenames: [
      ".gitignore",
      ".dockerignore",
      ".npmignore",
      ".prettierignore",
      ".eslintignore",
      ".stylelintignore",
      ".containerignore",
      ".hgignore",
    ],
    extensions: ["gitignore", "dockerignore", "npmignore", "hgignore"],
  },
  (g) => {
    g.mode("root").rules(
      lineComment("#", { atLineStart: true }),
      lit("!", "oper", { atLineStart: true }),
      rule(p.seq("\\", p.notLook(p.char(cs.nl)), p.anyUtf8()).emit("esc")),
      rule(globBracketPat),
      lit(["**", "*", "?"], "oper"),
      lit("/", "punct"),
    );
  },
);
