import {
  ALPHA_BYTES,
  CCBit,
  HEX_BYTES,
  type LangSpec,
  lit,
  pat,
  type PatNode,
  patRule,
} from "../tools/compiler/dsl/index.ts";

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

const regexSpec: LangSpec = {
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
};

export default regexSpec;
