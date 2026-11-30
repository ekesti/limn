import { CCBit, type TokenKey } from "./ir.ts";

/** Language-agnostic pattern micro-opcodes executed by VMOp.Pat. */
export enum PatOp {
  Ret = 0,
  Lit = 1,
  LitFold = 2,
  Class = 3,
  NotClass = 4,
  Span = 5,
  SpanNot = 6,
  AnyUtf8 = 7,
  // 0=atLimit, 1=atEol, 2=atByte0, 3=prevNotDigit, 4=lineStartOrSpace, 5=spaceOrEof
  Assert = 8,
  Choice = 9, // u16 failOff
  Commit = 10, // u16 jumpOff
  Jump = 11, // u16 off
  Look = 12, // neg(0/1), u16 patOff
  Mark = 13, // slot(0..7)
  Emit = 14, // slotA, slotB, kind, flags(1=todo, 2=trimRight)
  Embed = 15, // slotA, slotB, mode(0=direct,1=lookup,2=firstWordSlice), arg1, arg2
  Balanced = 16, // openB, closeB, flags(1=quotes,2=skipCode,4=stopMask), stopMaskIdx?, innerEndSlot, outerEndSlot
  Until = 17, // closeStrIdx, flags(1=fold,2=tagBoundary,4=consumeClose,8=hasFb), fbStrIdx?, endSlot
  CapRun = 18, // mode(0=repeatCharInMask,1=runNotInMask), maskIdx, minLen, maxLen
  ScanCapClose = 19, // mode(0=fence,1=enclosed,2=inlineLine), arg0, arg1, bodyEndSlot, closeEndSlot
  LineContLimit = 20, // contByte
  SetLimit = 21, // maxBytes (u16)
  TableBranch = 22, // tableIdx, slotA, slotB, u16 kwdOff, u16 otherOff
  StdNum = 23, // cursor.ScanNumber
  NotInLine = 24, // byte (checked when capChar == byte)
  SkipToLimit = 25, // cur = limit
  ScanEscape = 26, // cursor.ScanEscape
  EmitTable = 27, // slotA, slotB, lookupA, lookupB, tableIdx, fallbackKind, flags(1=trimRight, 2=requireHit)
  ScanIndentBlock = 28, // bodyStartSlot, bodyEndSlot
}

export type PatAssertKind = 0 | 1 | 2 | 3 | 4 | 5;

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
  | { readonly p: "notInLine"; readonly byte: string }
  | { readonly p: "skipToLimit" }
  | {
      readonly p: "scanIndentBlock";
      readonly bodyStartSlot: number;
      readonly bodyEndSlot: number;
    };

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
  lineStartOrSpace: (): PatNode => ({ p: "assert", kind: 4 }),
  spaceOrEof: (): PatNode => ({ p: "assert", kind: 5 }),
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
  notInLine: (byte: string): PatNode => ({ p: "notInLine", byte }),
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

