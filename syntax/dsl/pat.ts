import {
  invertRangeMask,
  rangeMaskFromBytes,
} from "../../tools/compiler/ir.ts";
import {
  CCBit,
  ccMask,
  type PatAssertKind,
  type PatNode,
  PatOp,
  type TokenKey,
} from "./compat.ts";

export { type PatAssertKind, type PatNode, PatOp };

export const pat = {
  lit: (s: string, fold?: boolean): PatNode => ({ p: "lit", s, fold }),
  cls: (cc: number, bytes?: string): PatNode => ({
    p: "cls",
    mask: ccMask(cc, bytes),
  }),
  bytes: (bytes: string): PatNode => ({
    p: "cls",
    mask: rangeMaskFromBytes(bytes),
  }),
  notCls: (bytes: string): PatNode => ({
    p: "cls",
    mask: invertRangeMask(rangeMaskFromBytes(bytes)),
  }),
  span: (cc: number, bytes?: string, min = 0, max = 0): PatNode => ({
    p: "span",
    mask: ccMask(cc, bytes),
    min,
    max,
  }),
  spanBytes: (bytes: string, min = 0, max = 0): PatNode => ({
    p: "span",
    mask: rangeMaskFromBytes(bytes),
    min,
    max,
  }),
  spanNot: (bytes: string, min = 0, max = 0): PatNode => ({
    p: "span",
    mask: invertRangeMask(rangeMaskFromBytes(bytes)),
    min,
    max,
  }),
  anyUtf8: (): PatNode => ({ p: "anyUtf8" }),
  atLimit: (): PatNode => ({ p: "assert", kind: 0 }),
  atEol: (): PatNode => ({ p: "assert", kind: 1 }),
  atByte0: (): PatNode => ({ p: "assert", kind: 2 }),
  spaceOrEof: (): PatNode => ({ p: "assert", kind: 3 }),
  seq: (...items: PatNode[]): PatNode => ({ p: "seq", items }),
  choice: (...alts: PatNode[]): PatNode => ({ p: "choice", alts }),
  opt: (item: PatNode): PatNode => ({ p: "opt", item }),
  repeat: (item: PatNode, min = 0): PatNode => ({ p: "repeat", item, min }),
  look: (item: PatNode): PatNode => ({ p: "look", item, neg: false }),
  notLook: (item: PatNode): PatNode => ({ p: "look", item, neg: true }),
  mark: (slot: string): PatNode => ({ p: "mark", slot }),
  emit: (
    a: string,
    b: string,
    kind: TokenKey,
    opts?: boolean | { todo?: boolean; trimRight?: boolean },
  ): PatNode => ({
    p: "emit",
    a,
    b,
    kind,
    todo: typeof opts === "boolean" ? opts : opts?.todo,
    trimRight: typeof opts === "object" ? opts.trimRight : undefined,
  }),
  token: (
    body: PatNode,
    kind: TokenKey,
    opts?: boolean | { todo?: boolean; trimRight?: boolean },
  ): PatNode => ({
    p: "token",
    body,
    kind,
    todo: typeof opts === "boolean" ? opts : opts?.todo,
    trimRight: typeof opts === "object" ? opts.trimRight : undefined,
  }),
  emitTable: (
    a: string,
    b: string,
    lookupA: string,
    lookupB: string,
    table: number,
    fallback: TokenKey,
    opts?: { trimRight?: boolean; requireHit?: boolean },
  ): PatNode => ({
    p: "emitTable",
    a,
    b,
    lookupA,
    lookupB,
    table,
    fallback,
    ...opts,
  }),
  embedDirect: (
    a: string,
    b: string,
    direct: string,
    fallback?: TokenKey,
  ): PatNode => ({
    p: "embed",
    a,
    b,
    direct,
    fallback,
  }),
  embedLookup: (a: string, b: string, lookup: string): PatNode => ({
    p: "embed",
    a,
    b,
    lookup,
  }),
  embedFirstWord: (
    a: string,
    b: string,
    nameA: string,
    nameB: string,
  ): PatNode => ({
    p: "embed",
    a,
    b,
    firstWordSlots: [nameA, nameB],
  }),
  embed: (
    body: PatNode,
    target:
      | { readonly direct: string; readonly fallback?: TokenKey }
      | { readonly lookup: string },
  ): PatNode => ({
    p: "embedBody",
    body,
    ...target,
  }),
  balanced: (
    open: string,
    close: string,
    opts?: {
      innerEnd?: string;
      outerEnd?: string;
      quotes?: boolean;
      skipCode?: boolean;
      stopBytes?: string;
    },
  ): PatNode => ({
    p: "balanced",
    open,
    close,
    quotes: opts?.quotes,
    skipCode: opts?.skipCode,
    stopMask: opts?.stopBytes ? rangeMaskFromBytes(opts.stopBytes) : undefined,
    innerEndSlot: opts?.innerEnd,
    outerEndSlot: opts?.outerEnd,
  }),
  until: (
    close: string,
    endSlot?: string,
    opts?: {
      fold?: boolean;
      tagBoundary?: boolean;
      consumeClose?: boolean;
      fallbackStop?: string;
    },
  ): PatNode => ({ p: "until", close, endSlot, ...opts }),
  scanFenceClose: (
    capA: string,
    capB: string,
    maxLead: number,
    bodyEndSlot?: string,
    closeEndSlot?: string,
  ): PatNode => ({
    p: "scanFenceClose",
    capA,
    capB,
    maxLead,
    bodyEndSlot,
    closeEndSlot,
  }),
  scanDelimClose: (
    capA: string,
    capB: string,
    preByte: string,
    postByte: string,
    bodyEndSlot?: string,
    closeEndSlot?: string,
  ): PatNode => ({
    p: "scanDelimClose",
    capA,
    capB,
    preByte: preByte ? preByte.charCodeAt(0) & 0xff : 0,
    postByte: postByte ? postByte.charCodeAt(0) & 0xff : 0,
    bodyEndSlot,
    closeEndSlot,
  }),
  scanInlineClose: (
    capA: string,
    capB: string,
    bodyEndSlot?: string,
    closeEndSlot?: string,
  ): PatNode => ({
    p: "scanInlineClose",
    capA,
    capB,
    bodyEndSlot,
    closeEndSlot,
  }),
  scanLineClose: (
    capA: string,
    capB: string,
    stripByte: string,
    bodyEndSlot?: string,
    closeEndSlot?: string,
  ): PatNode => ({
    p: "scanLineClose",
    capA,
    capB,
    stripByte: stripByte ? stripByte.charCodeAt(0) & 0xff : 0,
    bodyEndSlot,
    closeEndSlot,
  }),
  lineContLimit: (contByte: string): PatNode => ({
    p: "lineContLimit",
    contByte,
  }),
  setLimit: (maxBytes: number): PatNode => ({ p: "setLimit", maxBytes }),
  tableHas: (table: number, a: string, b: string): PatNode => ({
    p: "tableHas",
    table,
    a,
    b,
  }),
  stdNum: (): PatNode => ({ p: "stdNum" }),
  scanEscape: (): PatNode => ({ p: "scanEscape" }),
  skipToLimit: (): PatNode => ({ p: "skipToLimit" }),
  scanIndentBlock: (
    bodyStartSlot: string,
    bodyEndSlot: string,
    indentSlots?: readonly [string, string],
  ): PatNode => ({
    p: "scanIndentBlock",
    indentA: indentSlots?.[0],
    indentB: indentSlots?.[1],
    bodyStartSlot,
    bodyEndSlot,
  }),
} as const;

export const ASCII_UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const ASCII_LOWER = "abcdefghijklmnopqrstuvwxyz";
export const HEX_BYTES = "0123456789abcdefABCDEF";
export const DIGIT_BYTES = "0123456789";
export const ALPHA_BYTES = ASCII_LOWER + ASCII_UPPER;
export const ALNUM_BYTES = ALPHA_BYTES + DIGIT_BYTES;
export const WS_BYTES = " \t";
export const ALL_WS_BYTES = " \t\r\n";
export const HYPHEN_IDENT_CONT = CCBit.IdentCont | CCBit.Hyphen;

function digitRun(cc: number, extra?: string): PatNode {
  return pat.seq(
    pat.cls(cc, extra),
    pat.repeat(
      pat.choice(pat.cls(cc, extra), pat.seq(pat.lit("_"), pat.cls(cc, extra))),
    ),
  );
}

export const PAT_STRICT_NUM: PatNode = pat.seq(
  pat.opt(pat.bytes("+-")),
  pat.choice(
    pat.seq(
      pat.choice(pat.lit("0x"), pat.lit("0X")),
      digitRun(CCBit.Digit, "abcdefABCDEF"),
    ),
    pat.seq(
      digitRun(CCBit.Digit),
      pat.opt(pat.seq(pat.lit("."), digitRun(CCBit.Digit))),
      pat.opt(
        pat.seq(
          pat.bytes("eE"),
          pat.opt(pat.bytes("+-")),
          digitRun(CCBit.Digit),
        ),
      ),
    ),
  ),
);
