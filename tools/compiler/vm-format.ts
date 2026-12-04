/**
 * Binary VM wire-protocol opcodes, flags, and limits.
 * Must stay 1:1 with `internal/vm/format.go`, `rust/src/vm/format.rs`,
 * `js/src/vm/format.ts`, and `zig/src/vm/format.zig`.
 */

export enum VMOp {
  Lit = 0,
  Word = 1,
  Number = 2,
  Quoted = 3,
  Comment = 4,
  Pat = 5,
  SharedRef = 6,
  SharedRefTrans = 7,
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
  HasFallback = 1 << 3,
  HasWordTrans = 1 << 4,
  HasKindTrans = 1 << 5,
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
  HasSuffix = 1 << 1,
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
  HasEscFlags = 1 << 6,
}

export enum VMEscFlag {
  Hex2 = 1 << 0,
  U4 = 1 << 1,
  U8 = 1 << 2,
  UBrace = 1 << 3,
  Oct3 = 1 << 4,
}

export enum VMCommentFlag {
  Block = 1 << 0,
  Nested = 1 << 1,
}

export enum VMModeFlag {
  HasLitGuard = 1 << 0,
  HasDefaultKind = 1 << 1,
  HasNewlineTrans = 1 << 2,
  HasDefaultTrans = 1 << 3,
  HasFastIdent = 1 << 4,
  HasIdentGuard = 1 << 5,
  HasFastQuoted = 1 << 6,
  HasFastNum = 1 << 7,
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
export const MAX_MARK_SLOTS = 16;

/** Language-agnostic pattern micro-opcodes executed by VMOp.Pat. */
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
  Emit = 12, // slotA, slotB, kind, flags(1=trimRight)
  EmitTable = 13, // slotA, slotB, lookupA, lookupB, tableIdx, fallbackKind, flags(1=trimRight, 2=requireHit)
  Embed = 14, // slotA, slotB, mode(0=direct,1=lookup,2=captureSlice,3=selfMode), arg1, arg2
  Balanced = 15, // openB, closeB, flags(1=requireClose,2=stopMask,4=hasSkip), stopMaskIdx?, skipGuardMaskIdx?, skipOff(u16)?, innerEndSlot, outerEndSlot
  Until = 16, // closeStrIdx, flags(1=fold,2=afterMask,4=consumeClose), afterMaskIdx?, endSlot
  ScanFenceClose = 17, // capA, capB, maxLead, bodyEndSlot, closeEndSlot
  ScanDelimClose = 18, // capA, capB, preStrIdx(0xff=inline), postByte, flags(1=singleLine), bodyEndSlot, closeEndSlot
  ScanLineClose = 19, // capA, capB, flags(1=stripSpace,2=stripTab,4=allowTrail), bodyEndSlot, closeEndSlot
  ScanIndentBlock = 20, // blockStartSlot, indentA(0xff=none), indentB, prefixByte(0=none), bodyStartSlot, bodyEndSlot
  SetLimit = 21, // maxBytes (u16)
  StdNum = 22,
  ScanEscape = 23,
}
