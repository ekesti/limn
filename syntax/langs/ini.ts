import {
  esc,
  cs,
  defineLang,
  lineComment,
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
    aliases: [
      "conf",
      "cfg",
      "properties",
      "editorconfig",
      "gitconfig",
      "gitmodules",
      "dosini",
      "systemd",
      "desktop",
      "reg",
    ],
    group: "data",
    filenames: [".editorconfig", ".gitconfig", ".gitmodules"],
    extensions: ["ini", "conf", "cfg", "properties", "service", "timer", "socket", "desktop", "reg"],
  },
  (g) => {
    const key = g.mode("key");
    const val = g.mode("val");

    key.skipSpaces().rules(
      lineComment(["#", ";", "!"], { atLineStart: true }),
      lineComment(["#", ";"], { prevIn: cs.ws }),
      rule(
        p.seq(
          p.lit("[").emit("punct"),
          p.span(cs.not("]\n")).emit("section"),
          p.opt(p.lit("]").emit("punct")),
        ),
        { atLineStart: true },
      ),
      rule(
        p.seq(
          p.notLook(p.char(cs.ws)),
          p.span(cs.not("=:\n"), { min: 1 }).emit("prop", { trimRight: true }),
          p.look(p.char(cs.of("=:"))),
        ),
        { atLineStart: true, trans: g.to(val) },
      ),
    );

    val
      .skipSpaces()
      .onNewline(g.to(key))
      .rules(
        lit(["\\\r\n", "\\\n"], "esc"),
        lit(["=", ":"], "oper"),
        lineComment(["#", ";"], { prevIn: cs.ws }),
        string('"', { escape: esc.backslash() }),
        string("'", { escape: esc.none }),
        rule(
          p.seq(
            p.notLook(p.char(cs.ws)),
            p.choice(
              p.seq(
                STRICT_NUM.emit("num"),
                p.choice(
                  p.seq(p.span(cs.ws, { min: 1 }), p.look(p.char(cs.of("#;")))),
                  p.seq(p.span(cs.ws), p.atEol()),
                ),
              ),
              p
                .repeat(
                  p.choice(
                    p.seq("\\", p.newline()),
                    p.span(cs.not(cs.allWs, "\\"), { min: 1 }),
                    "\\",
                    p.seq(
                      p.notLook(
                        p.choice(
                          p.char(cs.nl),
                          p.seq(p.char(cs.ws), p.char(cs.of("#;"))),
                        ),
                      ),
                      p.char(cs.any),
                    ),
                  ),
                  1,
                )
                .classify(iniConsts, "str", { trimRight: true }),
            ),
          ),
        ),
      );
  },
);
