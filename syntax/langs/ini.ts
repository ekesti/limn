import {
  cs,
  defineLang,
  lineComment,
  lineSpan,
  lit,
  p,
  rule,
  STRICT_NUM,
  string,
  words,
} from "../dsl/index.ts";

const iniConsts = words({ const: "true false yes no on off" });

export default defineLang(
  {
    name: "ini",
    aliases: ["conf", "cfg", "properties", "dotenv", "env"],
    group: "data",
    extensions: ["ini", "conf", "env"],
  },
  (g) => {
    const key = g.mode("key");
    const val = g.mode("val");

    key.skipSpaces().rules(
      lineComment(["#", ";"], { atLineStart: true }),
      lineSpan("[", "section", { atLineStart: true }),
      rule(
        p.seq(
          p.notLook(p.char(cs.ws)),
          p.span(cs.not("=:\n"), { min: 1 }).emit("prop", { trimRight: true }),
          p.look(p.char(cs.of("=:"))),
        ),
        { trans: g.to(val) },
      ),
    );

    val
      .skipSpaces()
      .onNewline(g.to(key))
      .rules(
        lit(["=", ":"], "oper"),
        lineComment(["#", ";"], { prevIn: cs.ws }),
        string('"', { escape: "backslash" }),
        string("'", { escape: "none" }),
        rule(
          p.seq(
            p.notLook(p.char(cs.ws)),
            p.choice(
              p.seq(STRICT_NUM.emit("num"), p.span(cs.ws), p.atEol()),
              p
                .span(cs.not("\n"), { min: 1 })
                .classify(iniConsts, "str", { trimRight: true }),
            ),
          ),
          { trans: g.to(key) },
        ),
      );
  },
);
