export type LangGroup =
  | "clike"
  | "data"
  | "js"
  | "markup"
  | "scripting"
  | "shell";

export interface LangMeta {
  readonly name: string;
  readonly group: LangGroup;
  readonly filenames?: readonly string[];
  readonly extensions?: readonly string[];
}

export type TokenKey =
  | "plain"
  | "kwd"
  | "type"
  | "const"
  | "num"
  | "str"
  | "esc"
  | "cmnt"
  | "func"
  | "var"
  | "prop"
  | "oper"
  | "punct"
  | "section"
  | "ins"
  | "del"
  | "err";

// Canonical TokenKind byte discriminants shared across Go, Rust, TS, and Zig.
export const TOKEN_KIND_ID: Readonly<Record<TokenKey, number>> = {
  plain: 0,
  kwd: 1,
  type: 2,
  const: 3,
  num: 4,
  str: 5,
  esc: 6,
  cmnt: 7,
  func: 8,
  var: 9,
  prop: 10,
  oper: 11,
  punct: 12,
  section: 13,
  ins: 14,
  del: 15,
  err: 16,
};

/**
 * Canonical sorted inclusive byte-range mask (`[lo0, hi0, lo1, hi1, ...]`, each charCode in 0..255).
 * Every runtime decodes this into a 256-bit mask (`[4]u64` in Go/Rust/Zig, `Uint8Array(256)` in TS).
 */
export type RangeMask = string;

export function rangeMaskFromPredicate(pred: (b: number) => boolean): RangeMask {
  let out = "";
  let b = 0;
  while (b < 256) {
    if (!pred(b)) {
      b++;
      continue;
    }
    const lo = b;
    while (b + 1 < 256 && pred(b + 1)) b++;
    out += String.fromCharCode(lo, b);
    b++;
  }
  return out;
}

export function rangeMaskFromSet(bytes: Iterable<number>): RangeMask {
  const arr = new Uint8Array(256);
  for (const b of bytes) arr[b & 0xff] = 1;
  return rangeMaskFromPredicate((b) => arr[b] !== 0);
}

export function rangeMaskFromBytes(s: string): RangeMask {
  const arr = new Uint8Array(256);
  for (let i = 0; i < s.length; i++) arr[s.charCodeAt(i) & 0xff] = 1;
  return rangeMaskFromPredicate((b) => arr[b] !== 0);
}

export function bytesFromRangeMask(mask: RangeMask): Set<number> {
  const out = new Set<number>();
  for (let i = 0; i + 1 < mask.length; i += 2) {
    const lo = mask.charCodeAt(i) & 0xff;
    const hi = mask.charCodeAt(i + 1) & 0xff;
    for (let b = lo; b <= hi; b++) out.add(b);
  }
  return out;
}

export function invertRangeMask(mask: RangeMask): RangeMask {
  const s = bytesFromRangeMask(mask);
  return rangeMaskFromPredicate((b) => !s.has(b));
}

export function unionRangeMask(a: RangeMask, b: RangeMask): RangeMask {
  const sa = bytesFromRangeMask(a);
  for (const x of bytesFromRangeMask(b)) sa.add(x);
  return rangeMaskFromSet(sa);
}

export function subtractRangeMask(a: RangeMask, b: RangeMask): RangeMask {
  const sa = bytesFromRangeMask(a);
  for (const x of bytesFromRangeMask(b)) sa.delete(x);
  return rangeMaskFromSet(sa);
}

export type TransSpec =
  | { readonly op: "stay" }
  | { readonly op: "set"; readonly mode: string }
  | { readonly op: "push"; readonly mode: string; readonly retMode?: string }
  | { readonly op: "pop"; readonly mode?: string }
  | { readonly op: "reset"; readonly mode: string }
  | { readonly op: "popReconsume" }
  | { readonly op: "setReconsume"; readonly mode: string };

export const tr = {
  stay: (): TransSpec => ({ op: "stay" }),
  set: (mode: string): TransSpec => ({ op: "set", mode }),
  push: (mode: string, retMode?: string): TransSpec => ({
    op: "push",
    mode,
    retMode,
  }),
  pop: (mode?: string): TransSpec => ({ op: "pop", mode }),
  reset: (mode: string): TransSpec => ({ op: "reset", mode }),
  popReconsume: (): TransSpec => ({ op: "popReconsume" }),
  setReconsume: (mode: string): TransSpec => ({ op: "setReconsume", mode }),
} as const;

export enum VMOp {
  Lit = 0,
  Word = 1,
  Number = 2,
  Quoted = 3,
  Comment = 4,
  Pat = 5,
}

export enum VMHdrFlag {
  AtLineStart = 1 << 0,
  PrevMask = 1 << 1,
  PrevInvert = 1 << 2,
  Trans = 1 << 3,
}

export enum VMLitFlag {
  CaseInsensitive = 1 << 0,
  RequireSpaceAfter = 1 << 1,
  HasNextMask = 1 << 2,
}

export enum VMWordFlag {
  RequireTableHit = 1 << 0,
  CallParen = 1 << 1,
  BangMacro = 1 << 2,
  HasFallback = 1 << 3,
  HasWordTrans = 1 << 4,
  HasKwdTrans = 1 << 5,
  // Bits 6..7 store nChecks (0..3).
  CheckCountShift = 6,
}

export enum VMWordCheckWhen {
  BeforeTable = 0,
  OnTableHit = 1,
  OnFallback = 2,
}

export enum VMNumFlag {
  DotLeading = 1 << 0,
}

export enum VMQuotedEsc {
  None = 0,
  BackslashSkip = 1,
  Backslash = 2,
  Doubled = 3,
}

export enum VMQuotedFlag {
  EscMask = 3,
  Multiline = 1 << 2,
  Triple = 1 << 3,
  HasPrefix = 1 << 4,
  PrefixFold = 1 << 5,
  ColonKey = 1 << 6,
}

export enum VMCommentFlag {
  Block = 1 << 0,
  Nested = 1 << 1,
  EmitTodo = 1 << 2,
}

export enum VMModeFlag {
  HasLitGuard = 1 << 0,
  HasDefaultKind = 1 << 1,
  HasNewlineTrans = 1 << 2,
  HasDefaultTrans = 1 << 3,
  HasFastIdent = 1 << 4,
  HasIdentGuard = 1 << 5,
  HasFastQuoted = 1 << 6,
  HasNumTrans = 1 << 7,
}

export enum VMTransOp {
  Stay = 0,
  Set = 1,
  Push = 2,
  Pop = 3,
  Reset = 4,
  PopReconsume = 5,
  PushRet = 6,
  SetReconsume = 7,
}

export enum VMAct {
  SkipWS = 0,
  SkipWSNL = 1,
  DefaultRun = 2,
  Newline = 3,
  IdentSimple = 4,
  IdentFast = 5,
  IdentGuard = 6,
  NumberFast = 7,
  PopReconsume = 8,
  QuotedFast0 = 9,
  QuotedFast1 = 10,
  LitGuard = 11,
  EmitSingleBase = 12, // 12..28 (17 TokenKinds)
  EmitTransBase = 29, // 29..44 (16 single-byte literals with trans)
  DirectBase = 45, // 45..159 (direct rule index 0..114)
  ChainBase = 160, // 160..255 (candidate chain index 0..95)
}

export const MAX_EMIT_TRANS_SLOTS = 16;
export const MAX_DIRECT_RULES = VMAct.ChainBase - VMAct.DirectBase;
export const MAX_WORD_CHECKS = 3;

export interface WordTransDef {
  readonly word: string;
  readonly trans?: TransSpec;
}

export interface WordCheckDef {
  readonly when: VMWordCheckWhen;
  readonly kind: TokenKey;
  readonly skipTable?: number;
  readonly guardMask: RangeMask;
  readonly node: PatNode;
}

export interface WordTableDef {
  readonly foldCase?: boolean;
  readonly groups: ReadonlyArray<readonly [kind: TokenKey, words: string]>;
}

export interface RuleCommon {
  readonly atLineStart?: boolean;
  readonly prevMask?: RangeMask;
  readonly prevInvert?: boolean;
  readonly trans?: TransSpec;
}

export type RuleDef = RuleCommon &
  (
    | {
        readonly op: VMOp.Lit;
        readonly lits: readonly string[];
        readonly emit?: TokenKey;
        readonly caseInsensitive?: boolean;
        readonly requireSpaceAfter?: boolean;
        readonly nextMask?: RangeMask;
      }
    | {
        readonly op: VMOp.Word;
        readonly startMask: RangeMask;
        readonly contMask: RangeMask;
        readonly requireTableHit?: boolean;
        readonly callParenSpaces?: boolean;
        readonly bangMacro?: boolean;
        readonly table?: number;
        readonly kwdTrans?: TransSpec;
        readonly wordTrans?: readonly WordTransDef[];
        readonly fallbackKind?: TokenKey;
        readonly checks?: readonly WordCheckDef[];
      }
    | {
        readonly op: VMOp.Number;
        readonly dotLeading?: boolean;
      }
    | {
        readonly op: VMOp.Quoted;
        readonly quoteByte: number;
        readonly emit?: TokenKey;
        readonly escape: VMQuotedEsc;
        readonly prefix?: string;
        readonly prefixFold?: boolean;
        readonly multiline?: boolean;
        readonly triple?: boolean;
        readonly colonKey?: boolean;
      }
    | {
        readonly op: VMOp.Comment;
        readonly block: boolean;
        readonly lits?: readonly string[];
        readonly open?: string;
        readonly close?: string;
        readonly nested?: boolean;
        readonly emitTodo?: boolean;
      }
    | {
        readonly op: VMOp.Pat;
        readonly firstMask: RangeMask;
        readonly node: PatNode;
      }
  );

export interface ModeDef {
  readonly name: string;
  readonly defaultKind?: TokenKey;
  readonly skipSpaces?: boolean;
  readonly newlineTrans?: TransSpec;
  readonly defaultTrans?: TransSpec;
  readonly rules: readonly RuleDef[];
}

export interface LangSpec extends LangMeta {
  readonly aliases?: readonly string[];
  readonly internal?: boolean;
  readonly rustCfg?: string;
  readonly baseLang?: string;
  readonly entryMode?: string;
  readonly tables: readonly WordTableDef[];
  readonly modes: readonly ModeDef[];
}

/** Language-agnostic pattern micro-opcodes executed by VMOp.Pat (v2: unified masks, explicit capture slots). */
export enum PatOp {
  Ret = 0,
  Lit = 1, // strIdx
  LitFold = 2, // strIdx
  Class = 3, // maskIdx
  Span = 4, // maskIdx, min, max
  AnyUtf8 = 5,
  Assert = 6, // 0=atLimit, 1=atEol, 2=atByte0, 3=spaceOrEof
  Choice = 7, // u16 failOff
  Commit = 8, // u16 jumpOff
  Jump = 9, // u16 off
  Look = 10, // neg(0/1), u16 subOff
  Mark = 11, // slot(0..15)
  Emit = 12, // slotA, slotB, kind, flags(1=todo, 2=trimRight)
  EmitTable = 13, // slotA, slotB, lookupA, lookupB, tableIdx, fallbackKind, flags(1=trimRight, 2=requireHit)
  Embed = 14, // slotA, slotB, mode(0=direct,1=lookup,2=firstWordSlice), arg1, arg2
  Balanced = 15, // openB, closeB, flags(1=quotes,2=skipCode,4=stopMask), stopMaskIdx?, innerEndSlot, outerEndSlot
  Until = 16, // closeStrIdx, flags(1=fold,2=tagBoundary,4=consumeClose,8=hasFb), fbStrIdx?, endSlot
  ScanFenceClose = 17, // capA, capB, maxLead, bodyEndSlot, closeEndSlot
  ScanDelimClose = 18, // capA, capB, preByte, postByte, bodyEndSlot, closeEndSlot
  ScanInlineClose = 19, // capA, capB, bodyEndSlot, closeEndSlot
  ScanLineClose = 20, // capA, capB, stripByte, bodyEndSlot, closeEndSlot
  ScanIndentBlock = 21, // indentA(0xff=none), indentB, bodyStartSlot, bodyEndSlot
  LineContLimit = 22, // contByte
  SetLimit = 23, // maxBytes (u16)
  TableHas = 24, // tableIdx, slotA, slotB
  StdNum = 25,
  SkipToLimit = 26,
  ScanEscape = 27,
}

export type PatAssertKind = 0 | 1 | 2 | 3;

export type PatNode =
  | { readonly p: "lit"; readonly s: string; readonly fold?: boolean }
  | { readonly p: "cls"; readonly mask: RangeMask }
  | {
      readonly p: "span";
      readonly mask: RangeMask;
      readonly min?: number;
      readonly max?: number;
    }
  | { readonly p: "anyUtf8" }
  | { readonly p: "assert"; readonly kind: PatAssertKind }
  | { readonly p: "seq"; readonly items: readonly PatNode[] }
  | { readonly p: "choice"; readonly alts: readonly PatNode[] }
  | { readonly p: "opt"; readonly item: PatNode }
  | { readonly p: "repeat"; readonly item: PatNode; readonly min?: number }
  | { readonly p: "look"; readonly item: PatNode; readonly neg?: boolean }
  | { readonly p: "mark"; readonly slot: string }
  | {
      readonly p: "emit";
      readonly a: string;
      readonly b: string;
      readonly kind: TokenKey;
      readonly todo?: boolean;
      readonly trimRight?: boolean;
    }
  | {
      readonly p: "token";
      readonly body: PatNode;
      readonly kind: TokenKey;
      readonly todo?: boolean;
      readonly trimRight?: boolean;
    }
  | {
      readonly p: "emitTable";
      readonly a: string;
      readonly b: string;
      readonly lookupA: string;
      readonly lookupB: string;
      readonly table: number;
      readonly fallback: TokenKey;
      readonly trimRight?: boolean;
      readonly requireHit?: boolean;
    }
  | {
      readonly p: "embed";
      readonly a: string;
      readonly b: string;
      readonly direct?: string;
      readonly fallback?: TokenKey;
      readonly lookup?: string;
      readonly firstWordSlots?: readonly [string, string];
    }
  | {
      readonly p: "embedBody";
      readonly body: PatNode;
      readonly direct?: string;
      readonly fallback?: TokenKey;
      readonly lookup?: string;
    }
  | {
      readonly p: "balanced";
      readonly open: string;
      readonly close: string;
      readonly quotes?: boolean;
      readonly skipCode?: boolean;
      readonly stopMask?: RangeMask;
      readonly innerEndSlot?: string;
      readonly outerEndSlot?: string;
    }
  | {
      readonly p: "until";
      readonly close: string;
      readonly fold?: boolean;
      readonly tagBoundary?: boolean;
      readonly consumeClose?: boolean;
      readonly fallbackStop?: string;
      readonly endSlot?: string;
    }
  | {
      readonly p: "scanFenceClose";
      readonly capA: string;
      readonly capB: string;
      readonly maxLead: number;
      readonly bodyEndSlot?: string;
      readonly closeEndSlot?: string;
    }
  | {
      readonly p: "scanDelimClose";
      readonly capA: string;
      readonly capB: string;
      readonly preByte: number;
      readonly postByte: number;
      readonly bodyEndSlot?: string;
      readonly closeEndSlot?: string;
    }
  | {
      readonly p: "scanInlineClose";
      readonly capA: string;
      readonly capB: string;
      readonly bodyEndSlot?: string;
      readonly closeEndSlot?: string;
    }
  | {
      readonly p: "scanLineClose";
      readonly capA: string;
      readonly capB: string;
      readonly stripByte: number;
      readonly bodyEndSlot?: string;
      readonly closeEndSlot?: string;
    }
  | {
      readonly p: "scanIndentBlock";
      readonly indentA?: string;
      readonly indentB?: string;
      readonly bodyStartSlot: string;
      readonly bodyEndSlot: string;
    }
  | { readonly p: "lineContLimit"; readonly contByte: string }
  | { readonly p: "setLimit"; readonly maxBytes: number }
  | {
      readonly p: "tableHas";
      readonly table: number;
      readonly a: string;
      readonly b: string;
    }
  | { readonly p: "stdNum" }
  | { readonly p: "scanEscape" }
  | { readonly p: "skipToLimit" };
