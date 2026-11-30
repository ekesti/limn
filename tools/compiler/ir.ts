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

export type TransSpec =
  | { readonly op: "stay" }
  | { readonly op: "set"; readonly mode: string }
  | { readonly op: "push"; readonly mode: string; readonly retMode?: string }
  | { readonly op: "pop"; readonly mode?: string }
  | { readonly op: "reset"; readonly mode: string }
  | { readonly op: "resetIfEmpty"; readonly mode: string }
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
  resetIfEmpty: (mode: string): TransSpec => ({ op: "resetIfEmpty", mode }),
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

export enum VMHdrFlag {
  AtLineStart = 1 << 0,
  PrevNot = 1 << 1,
  Boundary = 1 << 2,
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
  HasExtraCont = 1 << 3,
  HasFallback = 1 << 4,
  HasWordTrans = 1 << 5,
  HasPrePat = 1 << 6,
  HasAfterPat = 1 << 7,
  HasKwdCallPat = 1 << 8,
  HasKwdTrans = 1 << 9,
}

export enum VMNumFlag {
  DotLeading = 1 << 0,
}

export enum VMQuotedFlag {
  Multiline = 1 << 0,
  Raw = 1 << 1,
  Escapes = 1 << 2,
  Triple = 1 << 3,
  HasPrefix = 1 << 4,
  ColonKey = 1 << 5,
  DoubledQuote = 1 << 6,
  PrefixFold = 1 << 7,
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
  ResetIfEmpty = 5,
  PopReconsume = 6,
  PushRet = 7,
  SetReconsume = 8,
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

export interface WordTransDef {
  readonly word: string;
  readonly trans?: TransSpec;
}

export interface WordTableDef {
  readonly foldCase?: boolean;
  readonly groups: ReadonlyArray<readonly [kind: TokenKey, words: string]>;
}

export interface RuleCommon {
  readonly atLineStart?: boolean;
  readonly prevNot?: number;
  readonly boundaryBytes?: string;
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
        readonly nextBytes?: string;
      }
    | {
        readonly op: VMOp.Word;
        readonly startCC: number;
        readonly contCC: number;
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
    | {
        readonly op: VMOp.Number;
        readonly dotLeading?: boolean;
      }
    | {
        readonly op: VMOp.Quoted;
        readonly quoteByte: number;
        readonly emit?: TokenKey;
        readonly prefix?: string;
        readonly prefixFold?: boolean;
        readonly multiline?: boolean;
        readonly raw?: boolean;
        readonly escapes?: boolean;
        readonly triple?: boolean;
        readonly colonKey?: boolean;
        readonly doubledQuote?: boolean;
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
        readonly firstCC?: number;
        readonly firstBytes?: string;
        readonly notFirstBytes?: string;
        readonly allNonNl?: boolean;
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

export const lit = (
  lits: readonly string[],
  emit?: TokenKey,
  trans?: TransSpec,
  extra?: Partial<Omit<Extract<RuleDef, { op: VMOp.Lit }>, "op" | "lits" | "emit" | "trans">>,
): RuleDef => ({ op: VMOp.Lit, lits, emit, trans, ...extra });

export const commentEol = (
  lits: readonly string[],
  extra?: Partial<Omit<Extract<RuleDef, { op: VMOp.Comment }>, "op" | "block" | "lits">>,
): RuleDef => ({ op: VMOp.Comment, block: false, lits, ...extra });

export const commentBlock = (
  open: string,
  close: string,
  extra?: Partial<Omit<Extract<RuleDef, { op: VMOp.Comment }>, "op" | "block" | "open" | "close">>,
): RuleDef => ({ op: VMOp.Comment, block: true, open, close, ...extra });

export const quoted = (
  quote: string,
  extra?: Partial<Omit<Extract<RuleDef, { op: VMOp.Quoted }>, "op" | "quoteByte">>,
): RuleDef => ({ op: VMOp.Quoted, quoteByte: quote.charCodeAt(0) & 0xff, ...extra });

export const word = (
  startCC: number,
  contCC: number,
  extra?: Partial<Omit<Extract<RuleDef, { op: VMOp.Word }>, "op" | "startCC" | "contCC">>,
): RuleDef => ({ op: VMOp.Word, startCC, contCC, ...extra });

export const numberRule = (
  extra?: Partial<Omit<Extract<RuleDef, { op: VMOp.Number }>, "op">>,
): RuleDef => ({ op: VMOp.Number, ...extra });

export const patRule = (
  first: { firstCC?: number; firstBytes?: string; notFirstBytes?: string; allNonNl?: boolean },
  node: PatNode,
  extra?: RuleCommon,
): RuleDef => ({ op: VMOp.Pat, ...first, node, ...extra });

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
  // 0=atLimit, 1=atEol, 2=atByte0, 3=spaceOrEof
  Assert = 8,
  Choice = 9, // u16 failOff
  Commit = 10, // u16 jumpOff
  Jump = 11, // u16 off
  Look = 12, // neg(0/1), u16 patOff
  Mark = 13, // slot(0..15)
  Emit = 14, // slotA, slotB, kind, flags(1=todo, 2=trimRight)
  Embed = 15, // slotA, slotB, mode(0=direct,1=lookup,2=firstWordSlice), arg1, arg2
  Balanced = 16, // openB, closeB, flags(1=quotes,2=skipCode,4=stopMask), stopMaskIdx?, innerEndSlot, outerEndSlot
  Until = 17, // closeStrIdx, flags(1=fold,2=tagBoundary,4=consumeClose,8=hasFb), fbStrIdx?, endSlot
  CapRun = 18, // mode(0=repeatCharInMask,1=runNotInMask), maskIdx, minLen, maxLen
  ScanCapClose = 19, // mode(0=fence,1=enclosed,2=inlineLine,3=line), arg0, arg1, bodyEndSlot, closeEndSlot
  LineContLimit = 20, // contByte
  SetLimit = 21, // maxBytes (u16)
  TableHas = 22, // tableIdx, slotA, slotB
  StdNum = 23, // cursor.ScanNumber
  SkipToLimit = 24, // cur = limit
  ScanEscape = 25, // cursor.ScanEscape
  EmitTable = 26, // slotA, slotB, lookupA, lookupB, tableIdx, fallbackKind, flags(1=trimRight, 2=requireHit)
  ScanIndentBlock = 27, // bodyStartSlot, bodyEndSlot
}

export type PatAssertKind = 0 | 1 | 2 | 3;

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
      readonly stopBytes?: string;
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
      readonly p: "capRun";
      readonly mode: 0 | 1;
      readonly bytes: string;
      readonly min: number;
      readonly max?: number;
    }
  | {
      readonly p: "scanCapClose";
      readonly mode: 0 | 1 | 2 | 3;
      readonly arg0: number;
      readonly arg1: number;
      readonly bodyEndSlot?: string;
      readonly closeEndSlot?: string;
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
  | { readonly p: "skipToLimit" }
  | {
      readonly p: "scanIndentBlock";
      readonly bodyStartSlot: string;
      readonly bodyEndSlot: string;
    };
