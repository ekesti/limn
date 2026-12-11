import { cs, defineLang, esc, lit, p, rule, string } from "../dsl/index.ts";

const csvFieldEnd = p.look(p.seq(p.span(cs.ws), p.choice(",", p.atEol())));

const csvNumber = p.seq(
  p.opt(p.char(cs.of("+-"))),
  p.choice(
    p.seq(
      p.span(cs.digit, { min: 1 }),
      p.opt(p.seq(".", p.span(cs.digit, { min: 1 }))),
    ),
    p.seq(".", p.span(cs.digit, { min: 1 })),
  ),
  p.opt(p.seq(p.char(cs.of("eE")), p.opt(p.char(cs.of("+-"))), p.span(cs.digit, { min: 1 }))),
);

export default defineLang(
  {
    name: "csv",
    group: "data",
    extensions: ["csv"],
  },
  (g) => {
    const field = g.mode("field");

    field.skipSpaces().rules(
      lit(",", "punct"),
      string('"', { multiline: true, escape: esc.doubled }),
      rule(p.seq(csvNumber.emit("num"), csvFieldEnd)),
      rule(
        p.seq(
          p.choice(p.litFold("true"), p.litFold("false"), p.litFold("null")).emit("const"),
          csvFieldEnd,
        ),
      ),
      rule(p.span(cs.not(",\r\n"), { min: 1 })),
    );
  },
);
