import type { Grammar } from "../engine.js";
import { TokenKind } from "../token.js";
import type { WordTable } from "../wordtable.js";

/** Lazily initializes and caches a Grammar singleton. */
export function onceGrammar(build: () => Grammar): () => Grammar {
  let cached: Grammar | undefined;
  return () => {
    if (cached === undefined) {
      cached = build();
    }
    return cached;
  };
}

/** Word table specification embedded in a compiled VM language spec. */
export interface VMWordTableSpec {
  readonly foldCase?: boolean;
  readonly groups: ReadonlyArray<{ readonly kind: number; readonly words: string }>;
}

/** Precompiled bytecode and pool specification for a VM-driven language grammar. */
export interface VMSpec {
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly tables?: readonly VMWordTableSpec[];
  readonly strings?: readonly string[];
  readonly masks?: readonly string[];
  readonly embeds?: ReadonlyArray<() => Grammar>;
  readonly patCode?: readonly number[];
  readonly code: readonly number[];
}

export const OP_LIT = 0;
export const OP_WORD = 1;
export const OP_NUMBER = 2;
export const OP_QUOTED = 3;
export const OP_COMMENT = 4;
export const OP_PAT = 5;

export const PAT_OP_RET = 0;
export const PAT_OP_FAIL = 1;
export const PAT_OP_LIT = 2;
export const PAT_OP_LIT_FOLD = 3;
export const PAT_OP_CLASS = 4;
export const PAT_OP_NOT_CLASS = 5;
export const PAT_OP_SPAN = 6;
export const PAT_OP_SPAN_NOT = 7;
export const PAT_OP_ANY_UTF8 = 8;
export const PAT_OP_ASSERT = 9;
export const PAT_OP_CHOICE = 10;
export const PAT_OP_COMMIT = 11;
export const PAT_OP_JUMP = 12;
export const PAT_OP_LOOK = 13;
export const PAT_OP_MARK = 14;
export const PAT_OP_EMIT = 15;
export const PAT_OP_EMBED = 16;
export const PAT_OP_BALANCED = 17;
export const PAT_OP_UNTIL = 18;
export const PAT_OP_CAP_RUN = 19;
export const PAT_OP_SCAN_CAP_CLOSE = 20;
export const PAT_OP_LINE_CONT_LIMIT = 21;
export const PAT_OP_SET_LIMIT = 22;
export const PAT_OP_TABLE_BRANCH = 23;
export const PAT_OP_STD_NUM = 24;
export const PAT_OP_NOT_IN_LINE = 25;
export const PAT_OP_SKIP_TO_LIMIT = 26;
export const PAT_OP_SCAN_ESCAPE = 27;
export const PAT_OP_EMIT_TABLE = 28;

export const CC_ALPHA = 1 << 0;
export const CC_DIGIT = 1 << 1;
export const CC_UNDER = 1 << 2;
export const CC_NONASCII = 1 << 3;
export const CC_HYPHEN = 1 << 4;
export const CC_DOT = 1 << 5;
export const CC_COLON = 1 << 6;
export const CC_NONSPACE = 1 << 7;
export const CC_IDENT_CONT = CC_ALPHA | CC_DIGIT | CC_UNDER | CC_NONASCII;
export const CC_NONASCII_VAL = CC_NONASCII | CC_NONSPACE;

export const HDR_AT_LINE_START = 1 << 0;
export const HDR_PREV_NOT = 1 << 1;
export const HDR_BOUNDARY = 1 << 2;
export const HDR_TRANS = 1 << 3;

export const LF_CASE_INSENSITIVE = 1 << 0;
export const LF_REQUIRE_SPACE_AFTER = 1 << 1;
export const LF_HAS_NEXT_MASK = 1 << 2;

export const WF_REQUIRE_TABLE_HIT = 1 << 0;
export const WF_CALL_PAREN = 1 << 1;
export const WF_BANG_MACRO = 1 << 2;
export const WF_HAS_EXTRA_START = 1 << 3;
export const WF_HAS_EXTRA_CONT = 1 << 4;
export const WF_HAS_FALLBACK = 1 << 5;
export const WF_HAS_WORD_TRANS = 1 << 6;
export const WF_HAS_PRE_PAT = 1 << 7;
export const WF_HAS_AFTER_PAT = 1 << 8;
export const WF_HAS_KWD_CALL_PAT = 1 << 9;

export const NF_DOT_LEADING = 1 << 0;
export const NF_REQUIRE_NON_IDENT_AFTER = 1 << 1;

export const QF_MULTILINE = 1 << 0;
export const QF_RAW = 1 << 1;
export const QF_ESCAPES = 1 << 2;
export const QF_TRIPLE = 1 << 3;
export const QF_HAS_PREFIX = 1 << 4;
export const QF_COLON_KEY = 1 << 5;

export const CF_BLOCK = 1 << 0;
export const CF_NESTED = 1 << 1;
export const CF_EMIT_TODO = 1 << 2;

export const MF_HAS_LIT_GUARD = 1 << 0;
export const MF_HAS_DEFAULT_KIND = 1 << 1;
export const MF_HAS_NEWLINE_TRANS = 1 << 2;
export const MF_HAS_DEFAULT_TRANS = 1 << 3;
export const MF_HAS_FAST_IDENT = 1 << 4;
export const MF_HAS_IDENT_GUARD = 1 << 5;
export const MF_HAS_FAST_QUOTED = 1 << 6;
export const MF_HAS_NUM_TRANS = 1 << 7;

export const TR_STAY = 0;
export const TR_SET = 1;
export const TR_PUSH = 2;
export const TR_POP = 3;
export const TR_RESET = 4;
export const TR_RESET_IF_EMPTY = 5;
export const TR_POP_RECONSUME = 6;
export const TR_PUSH_RET = 7;
export const TR_SET_RECONSUME = 8;

export const ACT_SKIP_WS = 0;
export const ACT_SKIP_WS_NL = 1;
export const ACT_DEFAULT_RUN = 2;
export const ACT_NEWLINE = 3;
export const ACT_IDENT_SIMPLE = 4;
export const ACT_IDENT_FAST = 5;
export const ACT_IDENT_GUARD = 6;
export const ACT_NUMBER_FAST = 7;
export const ACT_POP_RECONSUME = 8;
export const ACT_QUOTED_FAST0 = 9;
export const ACT_QUOTED_FAST1 = 10;
export const ACT_LIT_GUARD = 11;
export const ACT_EMIT_SINGLE_BASE = 12;
export const ACT_EMIT_TRANS_BASE = 29;
export const ACT_DIRECT_BASE = 45;
export const ACT_CHAIN_BASE = 160;
export const MAX_EMIT_TRANS_SLOTS = 16;

let byteCCTable: Uint8Array | undefined;

export function ensureByteCC(): Uint8Array {
  if (byteCCTable !== undefined) return byteCCTable;
  const t = new Uint8Array(256);
  for (let b = 0; b < 256; b++) {
    let c = 0;
    if ((b >= 97 && b <= 122) || (b >= 65 && b <= 90)) {
      c |= CC_ALPHA;
    } else if (b >= 48 && b <= 57) {
      c |= CC_DIGIT;
    } else if (b === 95) {
      c |= CC_UNDER;
    } else if (b >= 0x80) {
      c |= CC_NONASCII;
    } else if (b === 45) {
      c |= CC_HYPHEN;
    } else if (b === 46) {
      c |= CC_DOT;
    } else if (b === 58) {
      c |= CC_COLON;
    }
    if (b !== 32 && b !== 9 && b !== 13 && b !== 10) {
      c |= CC_NONSPACE;
    }
    t[b] = c;
  }
  byteCCTable = t;
  return t;
}

export function charCC(byteCC: Uint8Array, ch: number): number {
  return ch < 256 ? byteCC[ch]! : CC_NONASCII_VAL;
}

export const EMPTY_MASK = new Uint8Array(0);

export function makeMask(s: string): Uint8Array {
  const m = new Uint8Array(256);
  for (let i = 0; i < s.length; i++) {
    m[s.charCodeAt(i) & 0xff] = 1;
  }
  return m;
}

export function hasMask(m: Uint8Array, ch: number): boolean {
  return ch < 256 && m.length > 0 && m[ch]! !== 0;
}

export interface VMTrans {
  readonly op: number;
  readonly mode: number;
  readonly retMode: number;
}

export const STAY_TRANS: VMTrans = { op: TR_STAY, mode: 0, retMode: 0xff };

export interface VMWordTrans {
  readonly word: string;
  readonly trans: VMTrans;
}

export interface VMRule {
  readonly op: number;
  readonly hdr: number;
  readonly prevNot: number;
  readonly boundaryMask: Uint8Array;
  readonly trans: VMTrans;
  readonly emit: TokenKind;
  readonly sub8: number;
  readonly sub16: number;
  readonly lits: readonly string[];
  readonly litsLower: readonly string[];
  readonly nextMask: Uint8Array;
  readonly contCC: number;
  readonly tableIdx: number;
  readonly extraCont: Uint8Array;
  readonly fallbackKind: TokenKind;
  readonly wordTrans: readonly VMWordTrans[];
  readonly kwdTrans: VMTrans;
  readonly quoteByte: number;
  readonly open: string;
  readonly closeStr: string;
  readonly patOff: number;
  readonly preGuard: Uint8Array;
  readonly afterGuard: Uint8Array;
  readonly afterKind: TokenKind;
  readonly kwdCallGuard: Uint8Array;
  readonly prePatOff: number;
  readonly afterPatOff: number;
  readonly kwdCallPatOff: number;
  readonly kwdCallSkipTable: number;
}

export interface FastIdentInfo {
  readonly cont: Uint8Array;
  readonly tableIdx: number;
  readonly simple: boolean;
  readonly bangMacro: boolean;
  readonly callParen: boolean;
  readonly hasPrePat: boolean;
  readonly hasAfterPat: boolean;
  readonly hasKwdCallPat: boolean;
  readonly preGuard: Uint8Array;
  readonly afterGuard: Uint8Array;
  readonly afterKind: TokenKind;
  readonly kwdCallGuard: Uint8Array;
  readonly prePatOff: number;
  readonly afterPatOff: number;
  readonly kwdCallPatOff: number;
  readonly kwdCallSkipTable: number;
  readonly fallbackKind: TokenKind;
  readonly wtFirstMask: Uint8Array;
  readonly wordTrans: readonly VMWordTrans[];
  readonly nonTableWtMask: Uint8Array;
  readonly nonTableWordTrans: readonly VMWordTrans[];
  readonly kwdTrans: VMTrans;
  readonly trans: VMTrans;
}

export const DISABLED_FAST_IDENT: FastIdentInfo = {
  cont: new Uint8Array(256),
  tableIdx: -1,
  simple: false,
  bangMacro: false,
  callParen: false,
  hasPrePat: false,
  hasAfterPat: false,
  hasKwdCallPat: false,
  preGuard: EMPTY_MASK,
  afterGuard: EMPTY_MASK,
  afterKind: TokenKind.Plain,
  kwdCallGuard: EMPTY_MASK,
  prePatOff: 0,
  afterPatOff: 0,
  kwdCallPatOff: 0,
  kwdCallSkipTable: -1,
  fallbackKind: TokenKind.Plain,
  wtFirstMask: EMPTY_MASK,
  wordTrans: [],
  nonTableWtMask: EMPTY_MASK,
  nonTableWordTrans: [],
  kwdTrans: STAY_TRANS,
  trans: STAY_TRANS,
};

export interface FastQuotedInfo {
  readonly stop: Uint8Array;
  readonly quoteByte: number;
  readonly emit: TokenKind;
  readonly multiline: boolean;
  readonly raw: boolean;
  readonly escapes: boolean;
  readonly colonKey: boolean;
  readonly trans: VMTrans;
}

export const DISABLED_FAST_QUOTED: FastQuotedInfo = {
  stop: EMPTY_MASK,
  quoteByte: 0,
  emit: TokenKind.Plain,
  multiline: false,
  raw: false,
  escapes: false,
  colonKey: false,
  trans: STAY_TRANS,
};

export interface FastSingleLit {
  readonly emit: TokenKind;
  readonly trans: VMTrans;
}

export interface FastLitGuard {
  readonly mask: Uint8Array;
  readonly chainIdx: number;
  readonly emit: TokenKind;
  readonly trans: VMTrans;
}

export interface CompiledMode {
  readonly action: Uint8Array;
  readonly guardChain: Uint8Array;
  readonly identGuardMask: Uint8Array;
  readonly litGuards: readonly FastLitGuard[];
  readonly chains: readonly Uint8Array[];
  readonly defaultKind: TokenKind;
  readonly newlineTr: VMTrans;
  readonly defaultTr: VMTrans;
  readonly numTrans: VMTrans;
  readonly fastIdent: FastIdentInfo;
  readonly fastQuoted: readonly [FastQuotedInfo, FastQuotedInfo];
  readonly fastSingle: readonly FastSingleLit[];
}

export interface CompiledVM {
  readonly byteCC: Uint8Array;
  readonly tables: readonly WordTable[];
  readonly strings: readonly string[];
  readonly stringsLower: readonly string[];
  readonly masks: readonly Uint8Array[];
  readonly patCode: Uint8Array;
  readonly rules: readonly VMRule[];
  readonly modes: readonly CompiledMode[];
  readonly embeds: ReadonlyArray<() => Grammar>;
}

export interface ExecResult {
  end: number;
  tr: VMTrans;
}

export const execRes: ExecResult = { end: 0, tr: STAY_TRANS };

export function isWordSpace(c: number): boolean {
  return c === 32 || c === 9 || c === 13 || c === 10;
}

export function skipHSpace(src: string, pos: number): number {
  const n = src.length;
  while (pos < n) {
    const c = src.charCodeAt(pos);
    if (c > 32 || (c !== 32 && c !== 9)) break;
    pos++;
  }
  return pos;
}

export function matchPrefixFold(src: string, pos: number, lowerPat: string): boolean {
  const plen = lowerPat.length;
  if (src.length - pos < plen) return false;
  for (let i = 0; i < plen; i++) {
    let c = src.charCodeAt(pos + i);
    if (c >= 65 && c <= 90) c += 32;
    if (c !== lowerPat.charCodeAt(i)) return false;
  }
  return true;
}

export function skipCodePoint(src: string, pos: number): number {
  const c = src.charCodeAt(pos);
  if (c >= 0xd800 && c <= 0xdbff && pos + 1 < src.length) {
    const lo = src.charCodeAt(pos + 1);
    if (lo >= 0xdc00 && lo <= 0xdfff) return pos + 2;
  }
  return pos + 1;
}

export function lookupWordTransSpan(
  src: string,
  start: number,
  end: number,
  list: readonly VMWordTrans[],
): VMWordTrans | undefined {
  const len = end - start;
  for (let i = 0; i < list.length; i++) {
    const wt = list[i]!;
    const w = wt.word;
    if (w.length !== len) continue;
    let eq = true;
    for (let j = 0; j < len; j++) {
      if (src.charCodeAt(start + j) !== w.charCodeAt(j)) {
        eq = false;
        break;
      }
    }
    if (eq) return wt;
  }
  return undefined;
}
