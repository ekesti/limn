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

/** Group-shared precompiled pool specification. */
export interface VMPoolSpec {
  readonly strings?: readonly string[];
  readonly masks?: readonly string[];
  readonly patCode?: string;
  readonly ruleCode?: string;
}

/** Decoded group-shared pool cached once per language group. */
export interface CompiledPool {
  readonly strings: readonly string[];
  readonly stringsLower: readonly string[];
  readonly masks: readonly Uint8Array[];
  readonly patCode: Uint8Array;
  readonly ruleCode: Uint8Array;
}

/** Precompiled bytecode and pool specification for a VM-driven language grammar. */
export interface VMSpec {
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly startMode?: number;
  readonly pool: () => CompiledPool;
  readonly tables?: readonly VMWordTableSpec[];
  readonly embeds?: ReadonlyArray<() => Grammar>;
  readonly code: string;
}

export const OP_LIT = 0;
export const OP_WORD = 1;
export const OP_NUMBER = 2;
export const OP_QUOTED = 3;
export const OP_COMMENT = 4;
export const OP_PAT = 5;
export const OP_SHARED_REF = 6;
export const OP_SHARED_REF_TRANS = 7;

export const PAT_OP_RET = 0;
export const PAT_OP_LIT = 1;
export const PAT_OP_LIT_FOLD = 2;
export const PAT_OP_CLASS = 3;
export const PAT_OP_SPAN = 4;
export const PAT_OP_ANY_UTF8 = 5;
export const PAT_OP_ASSERT = 6;
export const PAT_OP_CHOICE = 7;
export const PAT_OP_COMMIT = 8;
export const PAT_OP_JUMP = 9;
export const PAT_OP_LOOK = 10;
export const PAT_OP_MARK = 11;
export const PAT_OP_EMIT = 12;
export const PAT_OP_EMIT_TABLE = 13;
export const PAT_OP_EMBED = 14;
export const PAT_OP_BALANCED = 15;
export const PAT_OP_UNTIL = 16;
export const PAT_OP_SCAN_FENCE_CLOSE = 17;
export const PAT_OP_SCAN_DELIM_CLOSE = 18;
export const PAT_OP_SCAN_LINE_CLOSE = 19;
export const PAT_OP_SCAN_INDENT_BLOCK = 20;
export const PAT_OP_SET_LIMIT = 21;
export const PAT_OP_STD_NUM = 22;
export const PAT_OP_SCAN_ESCAPE = 23;

export const HDR_AT_LINE_START = 1 << 0;
export const HDR_PREV_MASK = 1 << 1;
export const HDR_PREV_INVERT = 1 << 2;
export const HDR_TRANS = 1 << 3;

export const LF_CASE_INSENSITIVE = 1 << 0;
export const LF_REQUIRE_SPACE_AFTER = 1 << 1;
export const LF_HAS_NEXT_MASK = 1 << 2;

export const WF_REQUIRE_TABLE_HIT = 1 << 0;
export const WF_CALL_PAREN = 1 << 1;
export const WF_HAS_FALLBACK = 1 << 3;
export const WF_HAS_WORD_TRANS = 1 << 4;
export const WF_HAS_KIND_TRANS = 1 << 5;

export const WC_BEFORE_TABLE = 0;
export const WC_ON_TABLE_HIT = 1;
export const WC_ON_FALLBACK = 2;

export const NF_DOT_LEADING = 1 << 0;
export const NF_HAS_SUFFIX = 1 << 1;

export const QESC_NONE = 0;
export const QESC_BACKSLASH_SKIP = 1;
export const QESC_BACKSLASH = 2;
export const QESC_DOUBLED = 3;

export const QF_ESC_MASK = 3;
export const QF_MULTILINE = 1 << 2;
export const QF_TRIPLE = 1 << 3;
export const QF_HAS_PREFIX = 1 << 4;
export const QF_PREFIX_FOLD = 1 << 5;

export const CF_BLOCK = 1 << 0;
export const CF_NESTED = 1 << 1;

export const MF_HAS_LIT_GUARD = 1 << 0;
export const MF_HAS_DEFAULT_KIND = 1 << 1;
export const MF_HAS_NEWLINE_TRANS = 1 << 2;
export const MF_HAS_DEFAULT_TRANS = 1 << 3;
export const MF_HAS_FAST_IDENT = 1 << 4;
export const MF_HAS_IDENT_GUARD = 1 << 5;
export const MF_HAS_FAST_QUOTED = 1 << 6;
export const MF_HAS_FAST_NUM = 1 << 7;

export const TR_STAY = 0;
export const TR_SET = 1;
export const TR_PUSH = 2;
export const TR_POP = 3;
export const TR_RESET = 4;
export const TR_POP_RECONSUME = 5;
export const TR_PUSH_RET = 6;
export const TR_SET_RECONSUME = 7;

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

export const EMPTY_MASK = new Uint8Array(0);

/** Decodes a range-encoded mask string ([lo0, hi0, lo1, hi1, ...]) into a 256-byte lookup table. */
export function makeMask(s: string): Uint8Array {
  const m = new Uint8Array(256);
  for (let i = 0; i + 1 < s.length; i += 2) {
    const lo = s.charCodeAt(i) & 0xff;
    const hi = s.charCodeAt(i + 1) & 0xff;
    for (let b = lo; b <= hi; b++) m[b] = 1;
  }
  return m;
}

export function hasMask(m: Uint8Array, ch: number): boolean {
  return m.length > 0 && m[ch < 0x80 ? ch : 0x80]! !== 0;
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

export interface VMWordCheck {
  readonly when: number;
  readonly kind: TokenKind;
  readonly consume: boolean;
  readonly noSpace: boolean;
  readonly skipTable: number;
  readonly guard: Uint8Array;
  readonly patOff: number;
}

export interface LitRule {
  readonly op: typeof OP_LIT;
  readonly hdr: number;
  readonly prevMask: Uint8Array;
  readonly trans: VMTrans;
  readonly emit: TokenKind;
  readonly flags: number;
  readonly lits: readonly string[];
  readonly litsLower: readonly string[];
  readonly nextMask: Uint8Array;
}

export interface WordRule {
  readonly op: typeof OP_WORD;
  readonly hdr: number;
  readonly prevMask: Uint8Array;
  readonly trans: VMTrans;
  readonly flags: number;
  readonly contMask: Uint8Array;
  readonly tableIdx: number;
  readonly wordTransFold: boolean;
  readonly fallbackKind: TokenKind;
  readonly wtFirstMask: Uint8Array;
  readonly wordTrans: readonly VMWordTrans[];
  readonly kindTransKind: TokenKind;
  readonly kindTrans: VMTrans;
  readonly checks: readonly VMWordCheck[];
}

export interface NumRule {
  readonly op: typeof OP_NUMBER;
  readonly hdr: number;
  readonly prevMask: Uint8Array;
  readonly trans: VMTrans;
  readonly flags: number;
  readonly suffixMask: Uint8Array;
  readonly suffixPat: number;
}

export interface QuotedRule {
  readonly op: typeof OP_QUOTED;
  readonly hdr: number;
  readonly prevMask: Uint8Array;
  readonly trans: VMTrans;
  readonly quoteByte: number;
  readonly emit: TokenKind;
  readonly flags: number;
  readonly stopMask: number;
  readonly prefix: string;
}

export interface CommentRule {
  readonly op: typeof OP_COMMENT;
  readonly hdr: number;
  readonly prevMask: Uint8Array;
  readonly trans: VMTrans;
  readonly flags: number;
  readonly open: string;
  readonly closeStr: string;
  readonly lits: readonly string[];
}

export interface PatRule {
  readonly op: typeof OP_PAT;
  readonly hdr: number;
  readonly prevMask: Uint8Array;
  readonly trans: VMTrans;
  readonly patOff: number;
}

export type VMRule = LitRule | WordRule | NumRule | QuotedRule | CommentRule | PatRule;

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
  readonly numHasSuffix: boolean;
  readonly numSuffixPat: number;
  readonly numSuffixGuard: Uint8Array;
  readonly fastIdent: WordRule | undefined;
  readonly fastQuoted0: QuotedRule | undefined;
  readonly fastQuoted1: QuotedRule | undefined;
  readonly fastSingle: readonly FastSingleLit[];
}

export interface CompiledVM {
  readonly tables: readonly WordTable[];
  readonly strings: readonly string[];
  readonly stringsLower: readonly string[];
  readonly masks: readonly Uint8Array[];
  readonly patCode: Uint8Array;
  readonly rules: readonly VMRule[];
  readonly modes: readonly CompiledMode[];
  readonly embeds: ReadonlyArray<() => Grammar>;
  readonly startMode: number;
}

interface ExecResult {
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

function asciiLower(c: number): number {
  return c >= 65 && c <= 90 ? c + 32 : c;
}

export function wtTag(first: number, last: number, len: number, fold = false): number {
  const f = fold ? asciiLower(first) : first;
  const l = fold ? asciiLower(last) : last;
  return (f ^ ((l << 3) & 0xff) ^ ((len * 17) & 0xff)) & 0xff;
}

export function lookupWordTransSpan(
  src: string,
  start: number,
  end: number,
  list: readonly VMWordTrans[],
  fold = false,
): VMWordTrans | undefined {
  const len = end - start;
  for (let i = 0; i < list.length; i++) {
    const wt = list[i]!;
    const w = wt.word;
    if (w.length !== len) continue;
    let eq = true;
    if (fold) {
      for (let j = 0; j < len; j++) {
        if (asciiLower(src.charCodeAt(start + j)) !== asciiLower(w.charCodeAt(j))) {
          eq = false;
          break;
        }
      }
    } else {
      for (let j = 0; j < len; j++) {
        if (src.charCodeAt(start + j) !== w.charCodeAt(j)) {
          eq = false;
          break;
        }
      }
    }
    if (eq) return wt;
  }
  return undefined;
}
