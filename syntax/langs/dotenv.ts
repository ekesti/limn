import {
  cs,
  defineLang,
  esc,
  lineComment,
  lit,
  p,
  rule,
  sigilIdent,
  STRICT_NUM,
  string,
  words,
} from "../dsl/index.ts";

const dotenvConsts = words({ const: "true false" });

export default defineLang(
  {
    name: "dotenv",
    aliases: ["env"],
    group: "data",
    extensions: ["env"],
  },
  (g) => {
    const key = g.mode("key");
    const valStart = g.mode("valStart");
    const unquotedVal = g.mode("unquotedVal");
    const afterVal = g.mode("afterVal");

    const braceVar = rule(
      p.seq("${", p.balanced("{", "}", { stop: cs.nl, requireClose: true })).emit("var"),
    );

    const dblStr = g.interpString("dblStr", {
      close: '"',
      multiline: true,
      escape: esc.backslash(),
      extraRules: [braceVar, sigilIdent("$", { emit: "var" })],
    });

    key.skipSpaces().rules(
      lineComment("#"),
      lit("export", "kwd", { atLineStart: true, nextIn: cs.ws }),
      rule(
        p.seq(
          p.seq(p.char(cs.identStart), p.span(cs.identCont.union(".-"))).emit("prop"),
          p.span(cs.ws),
          p.lit("=").emit("oper"),
        ),
        { trans: g.to(valStart) },
      ),
    );

    valStart
      .skipSpaces()
      .onNewline(g.to(key))
      .onDefault(g.toReconsume(unquotedVal))
      .rules(
        lineComment("#"),
        lit('"', "str", { trans: g.push(dblStr, { returnTo: afterVal }) }),
        string("'", { multiline: true, escape: esc.none, trans: g.to(afterVal) }),
        string("`", { multiline: true, escape: esc.none, trans: g.to(afterVal) }),
        rule(
          p.seq(
            STRICT_NUM.emit("num"),
            p.choice(
              p.seq(p.span(cs.ws), p.look("#")),
              p.seq(p.span(cs.ws), p.atEol()),
            ),
          ),
          { trans: g.to(afterVal) },
        ),
        rule(
          p.seq(
            p.span(cs.alpha, { min: 1 }).classify(dotenvConsts, "str"),
            p.choice(
              p.seq(p.span(cs.ws), p.look("#")),
              p.seq(p.span(cs.ws), p.atEol()),
            ),
          ),
          { trans: g.to(afterVal) },
        ),
      );

    unquotedVal
      .defaultKind("str")
      .onNewline(g.to(key))
      .rules(
        lit("\r", "plain"),
        lineComment("#"),
        lit("\\$", "esc"),
        braceVar,
        sigilIdent("$", { emit: "var" }),
        // Keep trailing spaces before an inline comment or EOL plain.
        rule(
          p.seq(p.span(cs.ws, { min: 1 }).emit("plain"), p.look(p.choice("#", p.atEol()))),
        ),
      );

    afterVal.skipSpaces().onNewline(g.to(key)).rules(lineComment("#"));
  },
);
