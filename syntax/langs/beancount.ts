import {
  cs,
  defineLang,
  esc,
  ident,
  lineComment,
  lit,
  p,
  rule,
  sigil,
  string,
  words,
} from "../dsl/index.ts";

const twoDigits = p.seq(p.char(cs.digit), p.char(cs.digit));
const beanDatePat = p.seq(
  twoDigits,
  twoDigits,
  "-",
  twoDigits,
  "-",
  twoDigits,
  p.notLook(p.char(cs.digit.union("-"))),
);

const acctSegPat = p.seq(p.char(cs.upper.union(cs.digit)), p.span(cs.alnum.union("-_")));
const beanAccountPat = p.seq(
  p.char(cs.upper),
  p.span(cs.alnum.union("-_")),
  p.repeat(p.seq(":", acctSegPat), 1),
);

const beanNumPat = p.seq(
  p.span(cs.digit, { min: 1 }),
  p.repeat(p.seq(",", p.span(cs.digit, { min: 3, max: 3 }))),
  p.opt(p.seq(".", p.span(cs.digit, { min: 1 }))),
  p.notLook(p.char(cs.identCont)),
);

const beanCurrencyPat = p.seq(
  p.char(cs.upper),
  p.span(cs.upper.union(cs.digit, "._-"), { min: 1 }),
  p.notLook(p.char(cs.identCont)),
);

const beanWords = words({
  kwd: "open close commodity pad balance note document price event query custom option include plugin pushtag poptag txn",
  const: "TRUE FALSE NULL",
});

export default defineLang(
  {
    name: "beancount",
    group: "data",
    extensions: ["beancount", "bean"],
  },
  (g) => {
    g.mode("root")
      .skipSpaces()
      .rules(
        lineComment(";"),
        // Org-mode section headings (`* Assets`, `** Banking`)
        rule(
          p
            .seq(
              p.span(cs.of("*"), { min: 1 }),
              p.span(cs.ws, { min: 1 }),
              p.span(cs.not("\n")),
            )
            .emit("section"),
          { atLineStart: true },
        ),
        string('"', { escape: esc.backslash(), multiline: true }),
        rule(beanDatePat.emit("num"), { prevNot: cs.identCont }),
        rule(beanAccountPat.emit("type"), { prevNot: cs.identCont.union(":") }),
        sigil("#", { cont: cs.alnum.union("-_./"), requireBody: true, emit: "prop" }),
        sigil("^", { cont: cs.alnum.union("-_./"), requireBody: true, emit: "prop" }),
        // Posting/transaction metadata keys (`invoice: "INV-01"`)
        rule(
          p.seq(p.char(cs.lower), p.span(cs.alnum.union("-_")), p.look(":")).emit("prop"),
          { prevNot: cs.identCont },
        ),
        rule(beanNumPat.emit("num"), { prevNot: cs.identCont }),
        rule(beanCurrencyPat.emit("const"), { prevNot: cs.identCont.union(":") }),
        ident({ table: beanWords }),
        lit(["@@", "@", "*", "!", "+", "-", "/", "="], "oper"),
        lit(["{{", "}}", "{", "}", "(", ")", "[", "]", ",", ":"], "punct"),
      );
  },
);
