import { cs, defineLang, lit, p, rule } from "../dsl/index.ts";

const httpBodyPat = p.seq(
  p.notLook("\n"),
  p.choice(
    p.seq(
      p.look(p.seq(p.span(cs.allWs), p.char(cs.of("{[")))),
      p.toLimit().embedLookup("json"),
    ),
    p.seq(
      p.look(p.seq(p.span(cs.allWs), p.choice("<!DOCTYPE", "<html"))),
      p.toLimit().embedLookup("html"),
    ),
    p.seq(
      p.look(p.seq(p.span(cs.allWs), "<")),
      p.toLimit().embedLookup("xml"),
    ),
    p.toLimit(),
  ),
);

export default defineLang(
  {
    name: "http",
    group: "shell",
    extensions: ["http"],
  },
  (g) => {
    const firstLine = g.mode("firstLine");
    const headers = g.mode("headers");
    const httpBody = g.mode("httpBody");

    firstLine.onNewline(g.to(headers)).rules(
      rule(
        p.seq(
          p.span(cs.not(" \n\r"), { min: 1 }).emit("kwd"),
          " ",
          p.span(cs.not(" \n\r"), { min: 1 }).emit("str"),
          p.opt(p.seq(" ", p.span(cs.not("\n\r"), { min: 1 }).emit("const"))),
          p.span(cs.not("\n")),
        ),
        { atLineStart: true },
      ),
    );

    headers.onNewline(g.to(httpBody)).rules(
      lit("\r", "plain"),
      rule(
        p.seq(
          p.span(cs.not(":\n\r"), { min: 1 }).emit("prop"),
          p.lit(":").emit("oper"),
          p.span(cs.ws),
          p.span(cs.not("\n\r")).emit("str"),
          p.opt("\r"),
          "\n",
        ),
        { atLineStart: true },
      ),
      rule(p.seq(p.span(cs.not("\n"), { min: 1 }), p.opt("\n")), {
        atLineStart: true,
      }),
    );

    httpBody.rules(rule(httpBodyPat));
  },
);
