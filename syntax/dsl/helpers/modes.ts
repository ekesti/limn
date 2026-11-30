import {
  CCBit,
  lit,
  type ModeDef,
  type RuleDef,
  tr,
  type WordTransDef,
  word,
} from "../../../tools/compiler/ir.ts";
import type { PatNode } from "../pat.ts";

/** Reusable mode after `.` member access: highlights method calls as `func` and suppresses keyword matches. */
export function afterDotMode(opts?: {
  readonly name?: string;
  readonly extraStartBytes?: string;
  readonly extraContBytes?: string;
  readonly prefixRules?: readonly RuleDef[];
  readonly afterPat?: { readonly kind?: "func" | "prop"; readonly guardBytes: string; readonly node: PatNode };
}): ModeDef {
  return {
    name: opts?.name ?? "afterDot",
    skipSpaces: true,
    defaultTrans: tr.popReconsume(),
    rules: [
      ...(opts?.prefixRules ?? []),
      word(CCBit.IdentStart, CCBit.IdentCont, {
        extraStartBytes: opts?.extraStartBytes,
        extraContBytes: opts?.extraContBytes,
        callParenSpaces: true,
        afterPat: opts?.afterPat,
        fallbackKind: "plain",
        trans: tr.pop(),
      }),
    ],
  };
}

/** Reusable mode after a type-introducing keyword (`class`, `struct`, `->`, etc.): emits unknown identifiers as `type`. */
export function typeExpectMode(opts?: {
  readonly name?: string;
  readonly extraStartBytes?: string;
  readonly extraContBytes?: string;
  readonly table?: number;
  readonly wordTrans?: readonly WordTransDef[];
}): ModeDef {
  return {
    name: opts?.name ?? "typeExpect",
    skipSpaces: true,
    defaultTrans: tr.popReconsume(),
    rules: [
      word(CCBit.IdentStart, CCBit.IdentCont, {
        extraStartBytes: opts?.extraStartBytes,
        extraContBytes: opts?.extraContBytes,
        table: opts?.table ?? 0,
        wordTrans: opts?.wordTrans,
        fallbackKind: "type",
        trans: tr.pop(),
      }),
    ],
  };
}

/** Builds a pair of balanced expression modes (`exprMode` + `nestedMode`) for string interpolation. */
export function nestedExprModes(opts: {
  readonly open: string;
  readonly close: string;
  readonly rules: readonly RuleDef[];
  readonly exprName?: string;
  readonly nestedName?: string;
}): ModeDef[] {
  const exprName = opts.exprName ?? "interpExpr";
  const nestedName = opts.nestedName ?? "interpNested";
  return [
    {
      name: exprName,
      skipSpaces: true,
      rules: [
        lit([opts.open], "punct", tr.push(nestedName)),
        lit([opts.close], "kwd", tr.pop()),
        ...opts.rules,
      ],
    },
    {
      name: nestedName,
      skipSpaces: true,
      rules: [
        lit([opts.open], "punct", tr.push(nestedName)),
        lit([opts.close], "punct", tr.pop()),
        ...opts.rules,
      ],
    },
  ];
}
