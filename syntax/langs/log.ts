import {
  esc,
  cs,
  defineLang,
  ident,
  lit,
  p,
  rule,
  sigil,
  string,
  words,
} from "../dsl/index.ts";

const LOG_URL_STOP = cs.allWs.union("\"'<>)]},");
const LOG_UNITS = ["ms", "us", "ns", "kb", "mb", "gb", "s", "m", "h"];

const logTable = words({
  foldCase: true,
  err: "error err fatal panic crit critical alert emerg fail failed",
  const: "warn warning deprecated true false null nil",
  ins: "info ok success passed",
  cmnt: "debug trace verbose",
});

const twoDigits = p.seq(p.char(cs.digit), p.char(cs.digit));
const logTimePat = p.seq(
  twoDigits,
  ":",
  twoDigits,
  ":",
  twoDigits,
  p.notLook(p.char(cs.digit.union(":"))),
  p.opt(p.seq(".", p.span(cs.digit, { min: 1 }))),
);

const logTimestampPat = p
  .choice(
    p.seq(
      twoDigits,
      twoDigits,
      "-",
      twoDigits,
      "-",
      twoDigits,
      p.notLook(p.char(cs.digit.union("-"))),
      p.opt(
        p.seq(
          p.char(cs.of("T ")),
          logTimePat,
          p.opt(
            p.choice("Z", p.seq(p.char(cs.of("+-")), twoDigits, ":", twoDigits)),
          ),
        ),
      ),
    ),
    logTimePat,
  )
  .emit("cmnt");

const logNumberPat = p.seq(
  p
    .choice(
      p.seq(p.look(p.litFold("0x")), p.stdNum()),
      p.seq(
        p.span(cs.digit, { min: 1 }),
        p.repeat(p.seq(p.char(cs.of(".:")), p.span(cs.digit, { min: 1 }))),
        p.opt(
          p.choice(
            "%",
            p.seq(p.choice(...LOG_UNITS), p.notLook(p.char(cs.identCont))),
          ),
        ),
      ),
    )
    .emit("num"),
  p.notLook(p.char(cs.identCont.union("-"))),
);

export default defineLang(
  {
    name: "log",
    aliases: ["logs"],
    group: "shell",
    extensions: ["log"],
  },
  (g) => {
    const logWordCont = cs.identCont.union(".-");
    g.mode("root").rules(
      sigil("http://", { stop: LOG_URL_STOP, emit: "str" }),
      sigil("https://", { stop: LOG_URL_STOP, emit: "str" }),
      string('"', { escape: esc.backslash() }),
      string("'", { escape: esc.backslash() }),
      rule(logTimestampPat, { prevNot: cs.digit }),
      rule(logNumberPat, { prevNot: cs.identCont.union("-") }),
      rule(p.seq(p.char(cs.identStart), p.span(logWordCont), p.look("=")).emit("prop")),
      ident({ table: logTable }),
      lit(["[", "]", "(", ")", "{", "}", ",", ";", ":"], "punct"),
      lit(["=", "-", ">"], "oper"),
    );
  },
);
