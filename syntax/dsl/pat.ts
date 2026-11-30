import {
  CCBit,
  type PatAssertKind,
  type PatNode,
  PatOp,
  type TokenKey,
} from "../../tools/compiler/ir.ts";

export { type PatAssertKind, type PatNode, PatOp };

export const pat = {
  lit: (s: string, fold?: boolean): PatNode => ({ p: "lit", s, fold }),
  cls: (cc: number, bytes?: string): PatNode => ({ p: "cls", cc, bytes }),
  bytes: (bytes: string): PatNode => ({ p: "cls", bytes }),
  notCls: (bytes: string): PatNode => ({ p: "notCls", bytes }),
  span: (cc: number, bytes?: string, min = 0, max = 0): PatNode => ({
    p: "span",
    cc,
    bytes,
    min,
    max,
  }),
  spanBytes: (bytes: string, min = 0, max = 0): PatNode => ({
    p: "span",
    bytes,
    min,
    max,
  }),
  spanNot: (bytes: string, min = 0): PatNode => ({ p: "spanNot", bytes, min }),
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
  mark: (slot: number): PatNode => ({ p: "mark", slot }),
  emit: (
    a: number,
    b: number,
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
  emitTable: (
    a: number,
    b: number,
    lookupA: number,
    lookupB: number,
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
  embedDirect: (a: number, b: number, direct: string, fallback?: TokenKey): PatNode => ({
    p: "embed",
    a,
    b,
    direct,
    fallback,
  }),
  embedLookup: (a: number, b: number, lookup: string): PatNode => ({
    p: "embed",
    a,
    b,
    lookup,
  }),
  embedFirstWord: (
    a: number,
    b: number,
    nameA: number,
    nameB: number,
  ): PatNode => ({
    p: "embed",
    a,
    b,
    firstWordSlots: [nameA, nameB],
  }),
  balanced: (
    open: string,
    close: string,
    innerEndSlot: number,
    outerEndSlot: number,
    opts?: { quotes?: boolean; skipCode?: boolean; stopBytes?: string },
  ): PatNode => ({
    p: "balanced",
    open,
    close,
    innerEndSlot,
    outerEndSlot,
    ...opts,
  }),
  until: (
    close: string,
    endSlot: number,
    opts?: {
      fold?: boolean;
      tagBoundary?: boolean;
      consumeClose?: boolean;
      fallbackStop?: string;
    },
  ): PatNode => ({ p: "until", close, endSlot, ...opts }),
  capRun: (bytes: string, min: number, max = 0): PatNode => ({
    p: "capRun",
    mode: 0,
    bytes,
    min,
    max,
  }),
  capDelim: (stopBytes: string, min: number, max: number): PatNode => ({
    p: "capRun",
    mode: 1,
    bytes: stopBytes,
    min,
    max,
  }),
  scanCapClose: (
    maxLead: number,
    bodyEndSlot: number,
    closeEndSlot: number,
  ): PatNode => ({
    p: "scanCapClose",
    mode: 0,
    arg0: maxLead,
    arg1: 0,
    bodyEndSlot,
    closeEndSlot,
  }),
  scanCapEnclosed: (
    preByte: string,
    postByte: string,
    bodyEndSlot: number,
    closeEndSlot: number,
  ): PatNode => ({
    p: "scanCapClose",
    mode: 1,
    arg0: preByte ? preByte.charCodeAt(0) & 0xff : 0,
    arg1: postByte ? postByte.charCodeAt(0) & 0xff : 0,
    bodyEndSlot,
    closeEndSlot,
  }),
  scanCapInline: (
    bodyEndSlot: number,
    closeEndSlot: number,
  ): PatNode => ({
    p: "scanCapClose",
    mode: 2,
    arg0: 0,
    arg1: 0,
    bodyEndSlot,
    closeEndSlot,
  }),
  scanCapLine: (
    stripByte: string,
    bodyEndSlot: number,
    closeEndSlot: number,
  ): PatNode => ({
    p: "scanCapClose",
    mode: 3,
    arg0: stripByte ? stripByte.charCodeAt(0) & 0xff : 0,
    arg1: 0,
    bodyEndSlot,
    closeEndSlot,
  }),
  lineContLimit: (contByte: string): PatNode => ({ p: "lineContLimit", contByte }),
  setLimit: (maxBytes: number): PatNode => ({ p: "setLimit", maxBytes }),
  tableHas: (table: number, a: number, b: number): PatNode => ({
    p: "tableHas",
    table,
    a,
    b,
  }),
  stdNum: (): PatNode => ({ p: "stdNum" }),
  scanEscape: (): PatNode => ({ p: "scanEscape" }),
  skipToLimit: (): PatNode => ({ p: "skipToLimit" }),
  scanIndentBlock: (bodyStartSlot: number, bodyEndSlot: number): PatNode => ({
    p: "scanIndentBlock",
    bodyStartSlot,
    bodyEndSlot,
  }),
  /** Match body and emit [0..1] as kind. */
  token: (
    body: PatNode,
    kind: TokenKey,
    opts?: boolean | { todo?: boolean; trimRight?: boolean },
  ): PatNode => pat.seq(pat.mark(0), body, pat.mark(1), pat.emit(0, 1, kind, opts)),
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
    pat.repeat(pat.choice(pat.cls(cc, extra), pat.seq(pat.lit("_"), pat.cls(cc, extra)))),
  );
}

/** Matches a strict numeric literal (int, hex, float, scientific with optional sign/underscores). */
export const PAT_STRICT_NUM: PatNode = pat.seq(
  pat.opt(pat.bytes("+-")),
  pat.choice(
    pat.seq(pat.choice(pat.lit("0x"), pat.lit("0X")), digitRun(CCBit.Digit, "abcdefABCDEF")),
    pat.seq(
      digitRun(CCBit.Digit),
      pat.opt(pat.seq(pat.lit("."), digitRun(CCBit.Digit))),
      pat.opt(pat.seq(pat.bytes("eE"), pat.opt(pat.bytes("+-")), digitRun(CCBit.Digit))),
    ),
  ),
);

