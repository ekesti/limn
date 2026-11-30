import { CCBit, TOKEN_KIND_ID, type TokenKey } from "./ir.ts";

/** Language-agnostic pattern micro-opcodes executed by VMOp.Pat. */
export enum PatOp {
  Ret = 0,
  Fail = 1,
  Lit = 2,
  LitFold = 3,
  Class = 4,
  NotClass = 5,
  Span = 6,
  SpanNot = 7,
  AnyUtf8 = 8,
  // 0=atLimit, 1=atEol, 2=atByte0, 3=prevNotDigit, 4=prevSpaceOrStart,
  // 5=atLineStart, 6=lineStartOrSpace, 7=spaceOrEof, 8=prevNotIdentCont
  Assert = 9,
  Choice = 10, // u16 failOff
  Commit = 11, // u16 jumpOff
  Jump = 12, // u16 off
  Look = 13, // neg(0/1), u16 patOff
  Mark = 14, // slot(0..7)
  Emit = 15, // slotA, slotB, kind, flags(1=todo, 2=trimRight)
  Embed = 16, // slotA, slotB, mode(0=direct,1=lookup,2=firstWordSlice), arg1, arg2
  Balanced = 17, // openB, closeB, flags(1=quotes,2=skipCode,4=stopMask), stopMaskIdx?, innerEndSlot, outerEndSlot
  Until = 18, // closeStrIdx, flags(1=fold,2=tagBoundary,4=consumeClose,8=hasFb), fbStrIdx?, endSlot
  CapRun = 19, // mode(0=repeatCharInMask,1=runNotInMask), maskIdx, minLen, maxLen
  ScanCapClose = 20, // mode(0=fence,1=enclosed,2=inlineLine), arg0, arg1, bodyEndSlot, closeEndSlot
  LineContLimit = 21, // contByte
  SetLimit = 22, // maxBytes (u16)
  TableBranch = 23, // tableIdx, slotA, slotB, u16 kwdOff, u16 otherOff
  StdNum = 24, // cursor.ScanNumber
  NotInLine = 25, // byte, onlyIfCap(0/1)
  SkipToLimit = 26, // cur = limit
  ScanEscape = 27, // cursor.ScanEscape
  EmitTable = 28, // slotA, slotB, lookupA, lookupB, tableIdx, fallbackKind, flags(1=trimRight, 2=requireHit)
}

export type PatAssertKind = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export type PatNode =
  | { readonly p: "lit"; readonly s: string; readonly fold?: boolean }
  | { readonly p: "cls"; readonly cc?: number; readonly bytes?: string }
  | { readonly p: "notCls"; readonly bytes: string }
  | {
      readonly p: "span";
      readonly cc?: number;
      readonly bytes?: string;
      readonly min?: number;
      readonly max?: number;
    }
  | { readonly p: "spanNot"; readonly bytes: string; readonly min?: number }
  | { readonly p: "anyUtf8" }
  | { readonly p: "assert"; readonly kind: PatAssertKind }
  | { readonly p: "seq"; readonly items: readonly PatNode[] }
  | { readonly p: "choice"; readonly alts: readonly PatNode[] }
  | { readonly p: "opt"; readonly item: PatNode }
  | { readonly p: "repeat"; readonly item: PatNode; readonly min?: number }
  | { readonly p: "look"; readonly item: PatNode; readonly neg?: boolean }
  | { readonly p: "mark"; readonly slot: number }
  | {
      readonly p: "emit";
      readonly a: number;
      readonly b: number;
      readonly kind: TokenKey;
      readonly todo?: boolean;
      readonly trimRight?: boolean;
    }
  | {
      readonly p: "emitTable";
      readonly a: number;
      readonly b: number;
      readonly lookupA: number;
      readonly lookupB: number;
      readonly table: number;
      readonly fallback: TokenKey;
      readonly trimRight?: boolean;
      readonly requireHit?: boolean;
    }
  | {
      readonly p: "embed";
      readonly a: number;
      readonly b: number;
      readonly direct?: string;
      readonly fallback?: TokenKey;
      readonly lookup?: string;
      readonly firstWordSlots?: readonly [number, number];
    }
  | {
      readonly p: "balanced";
      readonly open: string;
      readonly close: string;
      readonly quotes?: boolean;
      readonly skipCode?: boolean;
      readonly stopBytes?: string;
      readonly innerEndSlot: number;
      readonly outerEndSlot: number;
    }
  | {
      readonly p: "until";
      readonly close: string;
      readonly fold?: boolean;
      readonly tagBoundary?: boolean;
      readonly consumeClose?: boolean;
      readonly fallbackStop?: string;
      readonly endSlot: number;
    }
  | {
      readonly p: "capRun";
      readonly mode: 0 | 1;
      readonly bytes: string;
      readonly min: number;
      readonly max?: number;
    }
  | {
      readonly p: "scanCapClose";
      readonly mode: 0 | 1 | 2;
      readonly arg0: number;
      readonly arg1: number;
      readonly bodyEndSlot: number;
      readonly closeEndSlot: number;
    }
  | { readonly p: "lineContLimit"; readonly contByte: string }
  | { readonly p: "setLimit"; readonly maxBytes: number }
  | {
      readonly p: "tableBranch";
      readonly table: number;
      readonly a: number;
      readonly b: number;
      readonly onKwd: PatNode;
      readonly onOther: PatNode;
    }
  | { readonly p: "stdNum" }
  | { readonly p: "scanEscape" }
  | { readonly p: "notInLine"; readonly byte: string; readonly onlyIfCap?: boolean }
  | { readonly p: "skipToLimit" };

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
  prevNotDigit: (): PatNode => ({ p: "assert", kind: 3 }),
  prevSpaceOrStart: (): PatNode => ({ p: "assert", kind: 4 }),
  atLineStart: (): PatNode => ({ p: "assert", kind: 5 }),
  lineStartOrSpace: (): PatNode => ({ p: "assert", kind: 6 }),
  spaceOrEof: (): PatNode => ({ p: "assert", kind: 7 }),
  prevNotIdentCont: (): PatNode => ({ p: "assert", kind: 8 }),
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
  lineContLimit: (contByte: string): PatNode => ({ p: "lineContLimit", contByte }),
  setLimit: (maxBytes: number): PatNode => ({ p: "setLimit", maxBytes }),
  tableBranch: (
    table: number,
    a: number,
    b: number,
    onKwd: PatNode,
    onOther: PatNode,
  ): PatNode => ({ p: "tableBranch", table, a, b, onKwd, onOther }),
  stdNum: (): PatNode => ({ p: "stdNum" }),
  scanEscape: (): PatNode => ({ p: "scanEscape" }),
  notInLine: (byte: string, onlyIfCap?: boolean): PatNode => ({
    p: "notInLine",
    byte,
    onlyIfCap,
  }),
  skipToLimit: (): PatNode => ({ p: "skipToLimit" }),
  /** Match body and emit [0..1] as kind. */
  token: (
    body: PatNode,
    kind: TokenKey,
    opts?: boolean | { todo?: boolean; trimRight?: boolean },
  ): PatNode => pat.seq(pat.mark(0), body, pat.mark(1), pat.emit(0, 1, kind, opts)),
} as const;

export const HEX_BYTES = "0123456789abcdefABCDEF";
export const DIGIT_BYTES = "0123456789";
export const ALPHA_BYTES = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const ALNUM_BYTES = ALPHA_BYTES + DIGIT_BYTES;
export const WS_BYTES = " \t";
export const ALL_WS_BYTES = " \t\r\n";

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

