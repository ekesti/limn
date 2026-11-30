import {
  CCBit,
  type LangSpec,
  lit,
  patRule,
  quoted,
  tr,
  word,
} from "../compiler/ir.ts";
import {
  ALL_WS_BYTES,
  ALPHA_BYTES,
  HEX_BYTES,
  pat,
  type PatNode,
} from "../compiler/pat.ts";
import { prefixed, spanToEol } from "../compiler/wrappers.ts";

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
  pat.seq(
    pat.prevNotDigit(),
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

const regexEscapePat: PatNode = pat.choice(
  pat.token(
    pat.seq(
      pat.lit("\\"),
      pat.choice(
        pat.seq(pat.notLook(pat.bytes("pPkuxc")), pat.anyUtf8()),
        pat.seq(pat.bytes("pP"), pat.lit("{"), pat.spanNot("}\n{", 1), pat.lit("}")),
        pat.seq(pat.lit("k<"), pat.spanNot(">\n<", 1), pat.lit(">")),
        pat.seq(pat.lit("u{"), pat.spanBytes(HEX_BYTES, 1), pat.lit("}")),
        pat.seq(
          pat.lit("u"),
          pat.bytes(HEX_BYTES),
          pat.bytes(HEX_BYTES),
          pat.bytes(HEX_BYTES),
          pat.bytes(HEX_BYTES),
        ),
        pat.seq(pat.lit("x"), pat.bytes(HEX_BYTES), pat.bytes(HEX_BYTES)),
        pat.seq(pat.lit("c"), pat.bytes(ALPHA_BYTES)),
        pat.anyUtf8(),
      ),
    ),
    "esc",
  ),
  pat.lit("\\"),
);

const regexCharClassPat: PatNode = pat.token(
  pat.seq(
    pat.lit("["),
    pat.opt(pat.lit("^")),
    pat.opt(pat.lit("]")),
    pat.repeat(
      pat.choice(
        pat.spanNot("]\\", 1),
        pat.seq(pat.lit("\\"), pat.anyUtf8()),
        pat.lit("\\"),
      ),
    ),
    pat.opt(pat.lit("]")),
  ),
  "type",
);

const regexGroupIntroPat: PatNode = pat.seq(
  pat.mark(0),
  pat.lit("("),
  pat.mark(1),
  pat.lit("?"),
  pat.emit(0, 1, "punct"),
  pat.choice(
    pat.seq(pat.bytes(":=!>"), pat.mark(2), pat.emit(1, 2, "oper")),
    pat.seq(pat.lit("<"), pat.bytes("=!"), pat.mark(2), pat.emit(1, 2, "oper")),
    pat.seq(
      pat.choice(pat.lit("P<"), pat.lit("<")),
      pat.mark(2),
      pat.cls(CCBit.IdentStart),
      pat.span(CCBit.IdentCont),
      pat.mark(3),
      pat.lit(">"),
      pat.mark(4),
      pat.emit(1, 2, "oper"),
      pat.emit(2, 3, "var"),
      pat.emit(3, 4, "oper"),
    ),
    pat.seq(
      pat.mark(2),
      pat.spanBytes(ALPHA_BYTES + "-", 1),
      pat.mark(3),
      pat.choice(
        pat.seq(
          pat.lit(":"),
          pat.mark(4),
          pat.emit(1, 2, "oper"),
          pat.emit(2, 3, "kwd"),
          pat.emit(3, 4, "oper"),
        ),
        pat.seq(
          pat.look(pat.lit(")")),
          pat.emit(1, 2, "oper"),
          pat.emit(2, 3, "kwd"),
        ),
      ),
    ),
  ),
);

const regexQuantifierPat: PatNode = pat.token(
  pat.seq(
    pat.lit("{"),
    pat.spanBytes(","),
    pat.cls(CCBit.Digit),
    pat.span(CCBit.Digit, ","),
    pat.lit("}"),
  ),
  "oper",
);

const httpBodyPat: PatNode = pat.seq(
  pat.mark(0),
  pat.choice(
    pat.seq(
      pat.look(pat.seq(pat.spanBytes(ALL_WS_BYTES), pat.bytes("{["))),
      pat.skipToLimit(),
      pat.mark(1),
      pat.embedLookup(0, 1, "json"),
    ),
    pat.seq(
      pat.look(
        pat.seq(
          pat.spanBytes(ALL_WS_BYTES),
          pat.choice(pat.lit("<!DOCTYPE"), pat.lit("<html")),
        ),
      ),
      pat.skipToLimit(),
      pat.mark(1),
      pat.embedLookup(0, 1, "html"),
    ),
    pat.seq(
      pat.look(pat.seq(pat.spanBytes(ALL_WS_BYTES), pat.lit("<"))),
      pat.skipToLimit(),
      pat.mark(1),
      pat.embedLookup(0, 1, "xml"),
    ),
    pat.skipToLimit(),
  ),
);

export const FORMAT_VM_LANGS: readonly LangSpec[] = [
  {
    name: "plain",
    aliases: ["text", "txt"],
    group: "shell",
    tables: [],
    modes: [{ name: "root", rules: [] }],
  },
  {
    name: "diff",
    aliases: ["patch"],
    group: "shell",
    extensions: ["diff", "patch"],
    tables: [],
    modes: [
      {
        name: "root",
        rules: [
          spanToEol("diff ", "section", { atLineStart: true }),
          spanToEol("index ", "section", { atLineStart: true }),
          spanToEol("--- ", "section", { atLineStart: true }),
          spanToEol("+++ ", "section", { atLineStart: true }),
          lit(["@@ "], "kwd", tr.set("hunkHead"), { atLineStart: true }),
          spanToEol("+", "ins", { atLineStart: true }),
          spanToEol("-", "del", { atLineStart: true }),
        ],
      },
      {
        name: "hunkHead",
        defaultKind: "kwd",
        newlineTrans: tr.set("root"),
        rules: [lit([" @@"], "kwd", tr.set("hunkTail"))],
      },
      {
        name: "hunkTail",
        defaultKind: "cmnt",
        newlineTrans: tr.set("root"),
        rules: [],
      },
    ],
  },
  {
    name: "regex",
    aliases: ["regexp"],
    group: "shell",
    rustCfg:
      'any(feature = "lang-js", feature = "lang-scripting", feature = "lang-shell")',
    tables: [],
    modes: [
      {
        name: "root",
        rules: [
          patRule({ firstBytes: "\\" }, regexEscapePat),
          patRule({ firstBytes: "[" }, regexCharClassPat),
          patRule({ firstBytes: "(" }, regexGroupIntroPat),
          lit(["(", ")", "|"], "punct"),
          lit(["*", "+", "?", "^", "$"], "oper"),
          patRule({ firstBytes: "{" }, regexQuantifierPat),
        ],
      },
    ],
  },
  {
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
          patRule({ firstCC: CCBit.Digit }, logTimestampPat),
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
  },
  {
    name: "http",
    group: "shell",
    extensions: ["http"],
    tables: [],
    modes: [
      {
        name: "firstLine",
        newlineTrans: tr.set("headerLineStart"),
        defaultTrans: tr.set("headerRest"),
        rules: [
          patRule(
            { notFirstBytes: " \n\r" },
            pat.seq(
              pat.mark(0),
              pat.spanNot(" \n\r", 1),
              pat.mark(1),
              pat.look(pat.lit(" ")),
              pat.emit(0, 1, "kwd"),
            ),
            { trans: tr.set("firstSpace1") },
          ),
        ],
      },
      {
        name: "firstSpace1",
        newlineTrans: tr.set("headerLineStart"),
        rules: [lit([" "], "plain", tr.set("firstUrl"))],
      },
      {
        name: "firstUrl",
        newlineTrans: tr.set("headerLineStart"),
        rules: [
          patRule(
            { notFirstBytes: " \n\r" },
            pat.seq(
              pat.mark(0),
              pat.spanNot(" \n\r", 1),
              pat.mark(1),
              pat.look(pat.lit(" ")),
              pat.emit(0, 1, "str"),
            ),
            { trans: tr.set("firstSpace2") },
          ),
          patRule(
            { notFirstBytes: "\n\r" },
            pat.token(pat.spanNot("\n\r", 1), "str"),
          ),
        ],
      },
      {
        name: "firstSpace2",
        newlineTrans: tr.set("headerLineStart"),
        rules: [lit([" "], "plain", tr.set("firstVer"))],
      },
      {
        name: "firstVer",
        defaultKind: "const",
        newlineTrans: tr.set("headerLineStart"),
        rules: [],
      },
      {
        name: "headerLineStart",
        newlineTrans: tr.set("httpBody"),
        defaultTrans: tr.set("headerRest"),
        rules: [
          lit(["\r"], "plain"),
          patRule(
            { notFirstBytes: ":\n\r" },
            pat.seq(
              pat.mark(0),
              pat.spanNot(":\n\r", 1),
              pat.mark(1),
              pat.look(pat.lit(":")),
              pat.emit(0, 1, "prop"),
            ),
            { trans: tr.set("headerColon") },
          ),
        ],
      },
      {
        name: "headerColon",
        newlineTrans: tr.set("headerLineStart"),
        rules: [lit([":"], "oper", tr.set("headerValSpace"))],
      },
      {
        name: "headerValSpace",
        skipSpaces: true,
        newlineTrans: tr.set("headerLineStart"),
        defaultTrans: tr.setReconsume("headerVal"),
        rules: [],
      },
      {
        name: "headerVal",
        defaultKind: "str",
        newlineTrans: tr.set("headerLineStart"),
        rules: [],
      },
      {
        name: "headerRest",
        newlineTrans: tr.set("headerLineStart"),
        rules: [],
      },
      {
        name: "httpBody",
        rules: [patRule({ allNonNl: true }, httpBodyPat)],
      },
    ],
  },
];
