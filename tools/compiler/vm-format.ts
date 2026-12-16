/**
 * Binary VM V2 wire-protocol opcodes, flags, and limits.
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
  /** When set, each literal entry is a raw single ASCII byte instead of a string-pool index. */
  InlineBytes = 1 << 3,
}

export enum VMWordFlag {
  RequireTableHit = 1 << 0,
  CallParen = 1 << 1,
  CamelType = 1 << 2,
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

export enum VMWordCheckFlag {
  Consume = 1 << 2,
  NoSpace = 1 << 3,
  HasTrans = 1 << 4,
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
  SkipSpaces = 1 << 0,
  HasDefaultKind = 1 << 1,
  HasNewlineTrans = 1 << 2,
  HasDefaultTrans = 1 << 3,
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

export enum PatLineCloseFlag {
  StripSpace = 1 << 0,
  StripTab = 1 << 1,
  AllowTrail = 1 << 2,
  /** Fence mode: strip <= maxLead spaces (' ' only), match >= cap.len repeats of cap[0], trailing hspace only. */
  FenceRepeat = 1 << 3,
}

export enum PatEmbedFlag {
  ModeMask = 3,
  /** Tail-only Tier-2 embed tracked across `scanFrom` checkpoints via `last_close`. */
  Tracked = 1 << 2,
  /** Bits 3..7 hold closing-line `TokenKind` (0..16) for `ScanLineClose` embeds. */
  CloseKindShift = 3,
}

export const MAX_WORD_CHECKS = 3;
export const MAX_MARK_SLOTS = 16;

/** Language-agnostic V2 pattern micro-opcodes executed by `VMOp.Pat`. */
export enum PatOp {
  Ret = 0,
  Byte = 1, // rawByte (ASCII 1-byte literal)
  Lit = 2, // strIdx
  LitFold = 3, // strIdx
  Class = 4, // maskIdx
  Span0 = 5, // maskIdx (min=0, max=inf)
  Span1 = 6, // maskIdx (min=1, max=inf)
  SpanRange = 7, // maskIdx, min, max
  AnyUtf8 = 8,
  Assert = 9, // 0=atLimit, 1=atEol, 2=atByte0, 3=spaceOrEof
  Choice8 = 10, // relFail (i8)
  Choice16 = 11, // relFail (i16le)
  Commit8 = 12, // relJump (i8)
  Commit16 = 13, // relJump (i16le)
  Look = 14, // hdr(bit0=neg, bit1=is16), len(u8|u16le), inline subpat..., Ret
  Mark = 15, // slot(0..15)
  EmitCur = 16, // slotA, kindFlags(bits0..6=kind, bit7=trimRight) — emits marks[slotA]..cur
  EmitSpan = 17, // slotA, slotB, kindFlags(bits0..6=kind, bit7=trimRight) — emits marks[slotA]..marks[slotB]
  EmitTable = 18, // slotA, slotB, lookupA, lookupB, tableIdx, fallbackKind, flags(1=trimRight, 2=requireHit)
  Embed = 19, // slotA, slotB, modeFlags(bits0..1=mode, bit2=tracked, bits3..7=closeKind), arg1, arg2
  Balanced = 20, // openB, closeB, flags(1=requireClose,2=stopMask,4=hasSkip), stopMask?, (skipGuardMask, skipOff:u16le)?, innerEndSlot, outerEndSlot
  Until = 21, // closeStrIdx, flags(1=fold,2=afterMask,4=consumeClose), afterMask?, endSlot
  ScanDelimClose = 22, // capA, capB, preStrIdx(0xff=singleLine), postByte, flags(1=singleLine), bodyEndSlot, closeEndSlot
  ScanLineClose = 23, // capA, capB, flags(PatLineCloseFlag), maxLead, bodyEndSlot, closeEndSlot
  ScanIndentBlock = 24, // blockStartSlot, indentA(0xff=none), indentB, prefixByte(0=none), bodyStartSlot, bodyEndSlot
  SetLimit = 25, // maxBytes (u16le)
  StdNum = 26,
  ScanEscape = 27, // escFlags
}
