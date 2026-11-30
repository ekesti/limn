import {
  CCBit,
  type LangSpec,
  lit,
  pat,
  type PatNode,
  patRule,
  prefixed,
  quoted,
  word,
} from "../tools/compiler/dsl/index.ts";

const LOG_URL_STOP = " \t\n\r\"'<>)]},";
const LOG_UNITS = ["ms", "us", "ns", "kb", "mb", "gb", "s", "m", "h"];

const twoDigits: PatNode = pat.seq(pat.cls(CCBit.Digit), pat.cls(CCBit.Digit));
const logTimePat: PatNode = pat.seq(
  twoDigits,
  pat.lit(":"),
  twoDigits,
  pat.lit(":"),
  twoDigits,
  pat.notLook(pat.cls(CCBit.Digit, ":")),
  pat.opt(pat.seq(pat.lit("."), pat.span(CCBit.Digit, undefined, 1))),
);
const logTimestampPat: PatNode = pat.token(
  pat.choice(
    pat.seq(
      twoDigits,
      twoDigits,
      pat.lit("-"),
      twoDigits,
      pat.lit("-"),
      twoDigits,
      pat.notLook(pat.cls(CCBit.Digit, "-")),
      pat.opt(
        pat.seq(
          pat.bytes("T "),
          logTimePat,
          pat.opt(
            pat.choice(
              pat.lit("Z"),
              pat.seq(pat.bytes("+-"), twoDigits, pat.lit(":"), twoDigits),
            ),
          ),
        ),
      ),
    ),
    logTimePat,
  ),
  "cmnt",
);

const logNumberPat: PatNode = pat.token(
  pat.choice(
    pat.seq(pat.look(pat.lit("0x", true)), pat.stdNum()),
    pat.seq(
      pat.span(CCBit.Digit, undefined, 1),
      pat.repeat(pat.seq(pat.bytes(".:"), pat.span(CCBit.Digit, undefined, 1))),
      pat.opt(
        pat.choice(
          pat.lit("%"),
          pat.seq(
            pat.choice(...LOG_UNITS.map((u) => pat.lit(u))),
            pat.notLook(pat.cls(CCBit.IdentCont)),
          ),
        ),
      ),
    ),
  ),
  "num",
);

const logSpec: LangSpec = {
  name: "log",
  aliases: ["logs"],
  group: "shell",
  extensions: ["log"],
  tables: [
    {
      foldCase: true,
      groups: [
        ["err", "error err fatal panic crit critical alert emerg fail failed"],
        ["const", "warn warning deprecated true false null nil"],
        ["ins", "info ok success passed"],
        ["cmnt", "debug trace verbose"],
      ],
    },
  ],
  modes: [
    {
      name: "root",
      rules: [
        prefixed("h", 0, 0, {
          prefix: "http://",
          stopBytes: LOG_URL_STOP,
          emit: "str",
        }),
        prefixed("h", 0, 0, {
          prefix: "https://",
          stopBytes: LOG_URL_STOP,
          emit: "str",
        }),
        quoted('"', { emit: "str", escapes: true }),
        quoted("'", { emit: "str", escapes: true }),
        patRule({ firstCC: CCBit.Digit }, logTimestampPat, { prevNot: CCBit.Digit }),
        patRule({ firstCC: CCBit.Digit }, logNumberPat),
        patRule(
          { firstCC: CCBit.IdentStart },
          pat.token(
            pat.seq(
              pat.cls(CCBit.IdentStart),
              pat.span(CCBit.IdentCont, ".-"),
              pat.look(pat.lit("=")),
            ),
            "prop",
          ),
        ),
        word(CCBit.IdentStart, CCBit.IdentCont, {
          extraContBytes: ".-",
          table: 0,
          requireTableHit: true,
        }),
        word(CCBit.IdentStart, CCBit.IdentCont, { table: 0 }),
        lit(["[", "]", "(", ")", "{", "}", ",", ";", ":"], "punct"),
        lit(["=", "-", ">"], "oper"),
      ],
    },
  ],
};

export default logSpec;
