import { cs, defineLang, esc, lit, p, rule, string } from "../dsl/index.ts";

const tsvFieldEnd = p.look(p.seq(p.span(cs.of(" ")), p.choice("\t", p.atEol())));

const tsvNumber = p.seq(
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
    name: "tsv",
    group: "data",
    extensions: ["tsv"],
  },
  (g) => {
    const field = g.mode("field");

    // Do not call skipSpaces() because cs.ws includes '\t', which is the column separator.
    field.rules(
      lit("\t", "punct"),
      rule(p.span(cs.of(" "), { min: 1 })),
      string('"', { multiline: true, escape: esc.doubled }),
      rule(p.seq(tsvNumber.emit("num"), tsvFieldEnd)),
      rule(
        p.seq(
          p.choice(p.litFold("true"), p.litFold("false"), p.litFold("null")).emit("const"),
          tsvFieldEnd,
        ),
      ),
      rule(p.span(cs.not("\t\r\n"), { min: 1 })),
    );
  },
);
