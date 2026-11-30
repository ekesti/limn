import { CCBit } from "../../../tools/compiler/ir.ts";
import { pat, type PatNode, WS_BYTES } from "../pat.ts";

// Declarative lookahead patterns (zero JS-specific code in VM!).
export const jsPropColonPat: PatNode = pat.choice(
  pat.seq(pat.lit(":"), pat.notLook(pat.lit(":"))),
  pat.lit("?:"),
);

export const jsOptCallPat: PatNode = pat.seq(
  pat.lit("?."),
  pat.spanBytes(WS_BYTES),
  pat.lit("("),
);

export const jsCallParenPat: PatNode = pat.choice(pat.lit("("), jsOptCallPat);

const jsRetTypeAtom: PatNode = pat.choice(
  pat.seq(pat.lit("("), pat.balanced("(", ")", 6, 7, { skipCode: true })),
  pat.seq(pat.lit("["), pat.balanced("[", "]", 6, 7, { skipCode: true })),
  pat.seq(pat.lit("{"), pat.balanced("{", "}", 6, 7, { skipCode: true })),
  pat.seq(
    pat.lit("<"),
    pat.balanced("<", ">", 6, 7, { skipCode: true, stopBytes: "\n;{" }),
  ),
  pat.seq(pat.notLook(pat.lit("=>")), pat.notCls("\n;,)")),
);

const jsArrowTail: PatNode = pat.choice(
  pat.lit("=>"),
  pat.seq(pat.lit(":"), pat.repeat(jsRetTypeAtom), pat.lit("=>")),
);

const jsParenArrowPat: PatNode = pat.seq(
  pat.lit("("),
  pat.balanced("(", ")", 4, 5, { skipCode: true, stopBytes: ";" }),
  pat.spanBytes(WS_BYTES),
  jsArrowTail,
);

const jsGenericArrowPat: PatNode = pat.seq(
  pat.lit("<"),
  pat.balanced("<", ">", 4, 5, { skipCode: true, stopBytes: "\n;{" }),
  pat.spanBytes(WS_BYTES),
  jsParenArrowPat,
);

const jsFuncKwPat: PatNode = pat.seq(
  pat.lit("function"),
  pat.notLook(pat.cls(CCBit.IdentCont, "$")),
);

const jsIdentArrowPat: PatNode = pat.seq(
  pat.cls(CCBit.IdentStart, "$"),
  pat.span(CCBit.IdentCont, "$"),
  pat.spanBytes(WS_BYTES),
  pat.lit("=>"),
);

const jsIdentRhsPat: PatNode = pat.choice(
  jsFuncKwPat,
  pat.seq(
    pat.lit("async"),
    pat.notLook(pat.cls(CCBit.IdentCont, "$")),
    pat.spanBytes(WS_BYTES, 1),
    pat.choice(jsParenArrowPat, jsGenericArrowPat, jsFuncKwPat, jsIdentArrowPat),
  ),
  jsIdentArrowPat,
);

const jsFuncRhsPat: PatNode = pat.seq(
  pat.setLimit(256),
  pat.lit("="),
  pat.spanBytes(WS_BYTES),
  pat.look(pat.cls(CCBit.IdentStart, "$(<")),
  pat.choice(jsParenArrowPat, jsGenericArrowPat, jsIdentRhsPat),
);

export const jsAfterIdentPat: PatNode = pat.choice(jsOptCallPat, jsFuncRhsPat);
