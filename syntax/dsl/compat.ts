// Temporary Phase-1 compatibility shim bridging v1 DSL constructors to Backend IR v2.
// Removed in Phase 3 once all languages migrate to Frontend DSL v2.
import {
  invertRangeMask,
  type LangMeta,
  type LangSpec,
  type ModeDef,
  type PatAssertKind,
  type PatNode,
  PatOp,
  type RangeMask,
  rangeMaskFromBytes,
  rangeMaskFromPredicate,
  type RuleCommon as IRRuleCommon,
  type RuleDef,
  subtractRangeMask,
  type TokenKey,
  tr,
  type TransSpec,
  VMOp,
  VMQuotedEsc,
  VMWordCheckWhen,
  type WordCheckDef,
  type WordTableDef,
  type WordTransDef,
} from "../../tools/compiler/ir.ts";

export {
  type LangMeta,
  type LangSpec,
  type ModeDef,
  type PatAssertKind,
  type PatNode,
  PatOp,
  type RangeMask,
  type RuleDef,
  type TokenKey,
  tr,
  type TransSpec,
  VMOp,
  VMQuotedEsc,
  VMWordCheckWhen,
  type WordCheckDef,
  type WordTableDef,
  type WordTransDef,
};

export enum CCBit {
  Alpha = 1 << 0,
  Digit = 1 << 1,
  Under = 1 << 2,
  NonASCII = 1 << 3,
  Hyphen = 1 << 4,
  Dot = 1 << 5,
  Colon = 1 << 6,
  NonSpace = 1 << 7,
  IdentStart = Alpha | Under | NonASCII,
  IdentCont = Alpha | Digit | Under | NonASCII,
}

const BYTE_CC = new Uint8Array(256);
for (let b = 0; b < 256; b++) {
  let c = 0;
  if ((b >= 97 && b <= 122) || (b >= 65 && b <= 90)) c |= CCBit.Alpha;
  else if (b >= 48 && b <= 57) c |= CCBit.Digit;
  else if (b === 95) c |= CCBit.Under;
  else if (b >= 0x80) c |= CCBit.NonASCII;
  else if (b === 45) c |= CCBit.Hyphen;
  else if (b === 46) c |= CCBit.Dot;
  else if (b === 58) c |= CCBit.Colon;
  if (b !== 32 && b !== 9 && b !== 13 && b !== 10) c |= CCBit.NonSpace;
  BYTE_CC[b] = c;
}

export function ccMask(cc = 0, extraBytes?: string): RangeMask {
  const extra = new Uint8Array(256);
  if (extraBytes) {
    for (let i = 0; i < extraBytes.length; i++) {
      extra[extraBytes.charCodeAt(i) & 0xff] = 1;
    }
  }
  return rangeMaskFromPredicate(
    (b) => (BYTE_CC[b]! & cc) !== 0 || extra[b] !== 0,
  );
}

export interface RuleCommon {
  readonly atLineStart?: boolean;
  readonly prevNot?: number;
  readonly boundaryBytes?: string;
  readonly trans?: TransSpec;
}

function toCommon(extra?: RuleCommon): IRRuleCommon {
  if (!extra) return {};
  let prevMask: RangeMask | undefined;
  let prevInvert: boolean | undefined;
  if (extra.prevNot && extra.boundaryBytes) {
    prevMask = subtractRangeMask(
      rangeMaskFromBytes(extra.boundaryBytes),
      ccMask(extra.prevNot),
    );
  } else if (extra.boundaryBytes) {
    prevMask = rangeMaskFromBytes(extra.boundaryBytes);
  } else if (extra.prevNot) {
    prevMask = ccMask(extra.prevNot);
    prevInvert = true;
  }
  return {
    atLineStart: extra.atLineStart,
    prevMask,
    prevInvert,
    trans: extra.trans,
  };
}

export const lit = (
  lits: readonly string[],
  emit?: TokenKey,
  trans?: TransSpec,
  extra?: RuleCommon & {
    readonly caseInsensitive?: boolean;
    readonly requireSpaceAfter?: boolean;
    readonly nextBytes?: string;
  },
): RuleDef => ({
  op: VMOp.Lit,
  lits,
  emit,
  caseInsensitive: extra?.caseInsensitive,
  requireSpaceAfter: extra?.requireSpaceAfter,
  nextMask: extra?.nextBytes ? rangeMaskFromBytes(extra.nextBytes) : undefined,
  ...toCommon({ ...extra, trans }),
});

export const commentEol = (
  lits: readonly string[],
  extra?: RuleCommon & { readonly emitTodo?: boolean },
): RuleDef => ({
  op: VMOp.Comment,
  block: false,
  lits,
  emitTodo: extra?.emitTodo,
  ...toCommon(extra),
});

export const commentBlock = (
  open: string,
  close: string,
  extra?: RuleCommon & {
    readonly nested?: boolean;
    readonly emitTodo?: boolean;
  },
): RuleDef => ({
  op: VMOp.Comment,
  block: true,
  open,
  close,
  nested: extra?.nested,
  emitTodo: extra?.emitTodo,
  ...toCommon(extra),
});

export const quoted = (
  quote: string,
  extra?: RuleCommon & {
    readonly emit?: TokenKey;
    readonly prefix?: string;
    readonly prefixFold?: boolean;
    readonly multiline?: boolean;
    readonly raw?: boolean;
    readonly escapes?: boolean;
    readonly triple?: boolean;
    readonly colonKey?: boolean;
    readonly doubledQuote?: boolean;
  },
): RuleDef => {
  let escape: VMQuotedEsc;
  if (extra?.doubledQuote) {
    escape = VMQuotedEsc.Doubled;
  } else if (extra?.raw) {
    escape = VMQuotedEsc.None;
  } else if (extra?.escapes) {
    escape = VMQuotedEsc.Backslash;
  } else {
    escape = VMQuotedEsc.BackslashSkip;
  }
  return {
    op: VMOp.Quoted,
    quoteByte: quote.charCodeAt(0) & 0xff,
    emit: extra?.emit,
    escape,
    prefix: extra?.prefix,
    prefixFold: extra?.prefixFold,
    multiline: extra?.multiline,
    triple: extra?.triple,
    colonKey: extra?.colonKey,
    ...toCommon(extra),
  };
};

export interface WordExtra extends RuleCommon {
  readonly extraStartBytes?: string;
  readonly extraContBytes?: string;
  readonly requireTableHit?: boolean;
  readonly callParenSpaces?: boolean;
  readonly bangMacro?: boolean;
  readonly table?: number;
  readonly kwdTrans?: TransSpec;
  readonly wordTrans?: readonly WordTransDef[];
  readonly fallbackKind?: TokenKey;
  readonly prePat?: { readonly guardBytes: string; readonly node: PatNode };
  readonly afterPat?: {
    readonly kind?: TokenKey;
    readonly guardBytes: string;
    readonly node: PatNode;
  };
  readonly kwdCallPat?: {
    readonly skipTable: number;
    readonly guardBytes: string;
    readonly node: PatNode;
  };
}

export const word = (
  startCC: number,
  contCC: number,
  extra?: WordExtra,
): RuleDef => {
  const checks: WordCheckDef[] = [];
  if (extra?.prePat) {
    checks.push({
      when: VMWordCheckWhen.BeforeTable,
      kind: "plain",
      guardMask: rangeMaskFromBytes(extra.prePat.guardBytes),
      node: extra.prePat.node,
    });
  }
  if (extra?.kwdCallPat) {
    checks.push({
      when: VMWordCheckWhen.OnTableHit,
      kind: "func",
      skipTable: extra.kwdCallPat.skipTable,
      guardMask: rangeMaskFromBytes(extra.kwdCallPat.guardBytes),
      node: extra.kwdCallPat.node,
    });
  }
  if (extra?.afterPat) {
    checks.push({
      when: VMWordCheckWhen.OnFallback,
      kind: extra.afterPat.kind ?? "func",
      guardMask: rangeMaskFromBytes(extra.afterPat.guardBytes),
      node: extra.afterPat.node,
    });
  }
  return {
    op: VMOp.Word,
    startMask: ccMask(startCC, extra?.extraStartBytes),
    contMask: ccMask(contCC, extra?.extraContBytes),
    requireTableHit: extra?.requireTableHit,
    callParenSpaces: extra?.callParenSpaces,
    bangMacro: extra?.bangMacro,
    table: extra?.table,
    kwdTrans: extra?.kwdTrans,
    wordTrans: extra?.wordTrans,
    fallbackKind: extra?.fallbackKind,
    checks: checks.length > 0 ? checks : undefined,
    ...toCommon(extra),
  };
};

export const numberRule = (
  extra?: RuleCommon & { readonly dotLeading?: boolean },
): RuleDef => ({
  op: VMOp.Number,
  dotLeading: extra?.dotLeading,
  ...toCommon(extra),
});

export const patRule = (
  first: {
    firstCC?: number;
    firstBytes?: string;
    notFirstBytes?: string;
    allNonNl?: boolean;
  },
  node: PatNode,
  extra?: RuleCommon,
): RuleDef => {
  let firstMask: RangeMask;
  if (first.allNonNl) {
    firstMask = invertRangeMask(rangeMaskFromBytes("\n"));
  } else if (first.notFirstBytes) {
    firstMask = invertRangeMask(rangeMaskFromBytes(first.notFirstBytes));
  } else {
    firstMask = ccMask(first.firstCC ?? 0, first.firstBytes);
  }
  return {
    op: VMOp.Pat,
    firstMask,
    node,
    ...toCommon(extra),
  };
};
