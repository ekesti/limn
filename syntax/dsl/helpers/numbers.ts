import { CCBit, patRule, type RuleCommon, type RuleDef } from "../../../tools/compiler/ir.ts";
import { pat, type PatNode } from "../pat.ts";

/** Matches an unsigned integer or decimal float (`123`, `3.14`). */
export const SIMPLE_FLOAT_PAT: PatNode = pat.token(
  pat.seq(
    pat.span(CCBit.Digit, undefined, 1),
    pat.opt(pat.seq(pat.lit("."), pat.span(CCBit.Digit, undefined, 1))),
  ),
  "num",
);

/** Matches a `-` followed by a standard number as `num`, or bare `-` as `oper`. */
export function negNumRule(extra?: RuleCommon): RuleDef {
  return patRule(
    { firstBytes: "-" },
    pat.choice(
      pat.token(
        pat.seq(pat.lit("-"), pat.look(pat.cls(CCBit.Digit, ".")), pat.stdNum()),
        "num",
      ),
      pat.token(pat.lit("-"), "oper"),
    ),
    extra,
  );
}
