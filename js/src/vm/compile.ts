import { decodeBase64 } from "../base64.js";
import { Grammar } from "../engine.js";
import { TokenKind } from "../token.js";
import { WordTable } from "../wordtable.js";
import * as F from "./format.js";
import { scanVM } from "./scan.js";

interface Reader {
  readonly code: Uint8Array;
  p: number;
}

function readTrans(rd: Reader): F.VMTrans {
  let op = rd.code[rd.p++]!;
  if (op === F.TR_STAY || op === F.TR_POP_RECONSUME) {
    return { op, mode: 0, retMode: 0xff };
  }
  const mode = rd.code[rd.p++]!;
  let retMode = 0xff;
  if (op === F.TR_PUSH_RET) {
    retMode = rd.code[rd.p++]!;
    op = F.TR_PUSH;
  }
  return { op, mode, retMode };
}

/** Lazily decodes and caches a group-shared pool singleton. */
export function oncePool(
  strings: readonly string[],
  masks: readonly string[],
  patCode?: string,
): () => F.CompiledPool {
  let cached: F.CompiledPool | undefined;
  return () => {
    if (cached === undefined) {
      cached = {
        strings,
        stringsLower: strings.map((s) => s.toLowerCase()),
        masks: masks.map(F.makeMask),
        patCode: patCode ? decodeBase64(patCode) : F.EMPTY_MASK,
      };
    }
    return cached;
  };
}

function parseWordTable(body: string, foldCase: boolean): WordTable {
  const groups: Array<{ kind: TokenKind; words: string }> = [];
  for (const line of body.split("\n")) {
    const sp = line.indexOf(" ");
    if (sp > 0) {
      groups.push({ kind: Number(line.slice(0, sp)) as TokenKind, words: line.slice(sp + 1) });
    }
  }
  return new WordTable(foldCase, ...groups);
}

function bucketOf(ch: number): number {
  return ch < 0x80 ? ch : 0x80;
}

function forEachFold(ch: number, fold: boolean, fn: (b: number) => void): void {
  const k = bucketOf(ch);
  fn(k);
  if (fold) {
    if (k >= 65 && k <= 90) fn(k + 32);
    else if (k >= 97 && k <= 122) fn(k - 32);
  }
}

function sameByte(ch: number, b: number, fold: boolean): boolean {
  const k = bucketOf(ch);
  return k === b || (fold && (k >= 65 && k <= 90 ? k + 32 === b : k >= 97 && k <= 122 && k - 32 === b));
}

function unionMask(dst: Uint8Array, src: Uint8Array): void {
  for (let i = 0; i < src.length; i++) if (src[i]) dst[i] = 1;
}

function masksEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function transEq(a: F.VMTrans, b: F.VMTrans): boolean {
  return a.op === b.op && a.mode === b.mode && a.retMode === b.retMode;
}

function isPlainSingleLit(r: F.LitRule, b: number): boolean {
  return (
    (r.hdr & (F.HDR_AT_LINE_START | F.HDR_PREV_MASK)) === 0 &&
    (r.flags & (F.LF_CASE_INSENSITIVE | F.LF_REQUIRE_SPACE_AFTER | F.LF_HAS_NEXT_MASK)) === 0 &&
    !r.lits.some((s) => s.length > 1 && bucketOf(s.charCodeAt(0)) === b)
  );
}

function compileVM(
  poolFn: () => F.CompiledPool,
  codeStr: string,
  rawTables?: string | readonly string[],
  embedsFn?: () => ReadonlyArray<() => Grammar>,
  startMode = 0,
): F.CompiledVM {
  const tableList =
    rawTables === undefined ? [] : typeof rawTables === "string" ? [rawTables] : rawTables;
  const tables: WordTable[] = new Array(tableList.length);
  const tableFolds: boolean[] = new Array(tableList.length);
  const rawBodies: Array<string | undefined> = new Array(tableList.length);
  const resolveRaw = (idx: number): string => {
    if (rawBodies[idx] !== undefined) return rawBodies[idx]!;
    const raw = tableList[idx]!;
    if (raw.charCodeAt(0) === 64) {
      const nl = raw.indexOf("\n");
      const baseIdx = Number(nl < 0 ? raw.slice(1) : raw.slice(1, nl));
      const baseBody = resolveRaw(baseIdx);
      tableFolds[idx] = tableFolds[baseIdx]!;
      const extra = nl < 0 ? "" : raw.slice(nl + 1);
      rawBodies[idx] = extra ? `${baseBody}\n${extra}` : baseBody;
    } else {
      tableFolds[idx] = raw.charCodeAt(0) === 33;
      rawBodies[idx] = tableFolds[idx] ? raw.slice(1) : raw;
    }
    return rawBodies[idx]!;
  };
  for (let i = 0; i < tableList.length; i++) {
    tables[i] = parseWordTable(resolveRaw(i), tableFolds[i]!);
  }

  const { strings, stringsLower, masks, patCode } = poolFn();
  const rd: Reader = { code: decodeBase64(codeStr), p: 0 };
  const numRules = rd.code[rd.p++]!;
  const numModes = rd.code[rd.p++]!;

  const ruleOps = new Uint8Array(numRules);
  const ruleSubs = new Uint8Array(numRules);
  const ruleHdrs = new Uint8Array(numRules);
  const ruleTriggerMasks: Array<Uint8Array | undefined> = new Array(numRules);
  const lits: F.LitRule[] = [];
  const words: F.WordRule[] = [];
  const nums: F.NumRule[] = [];
  const quoted: F.QuotedRule[] = [];
  const comments: F.CommentRule[] = [];
  const pats: F.PatRule[] = [];

  for (let i = 0; i < numRules; i++) {
    const op = rd.code[rd.p++]!;
    const hdr = rd.code[rd.p++]!;
    const prevMask = hdr & F.HDR_PREV_MASK ? masks[rd.code[rd.p++]!]! : F.EMPTY_MASK;
    const trans = hdr & F.HDR_TRANS ? readTrans(rd) : F.STAY_TRANS;
    ruleOps[i] = op;
    ruleHdrs[i] = hdr;

    switch (op) {
      case F.OP_LIT: {
        const emit = rd.code[rd.p++]! as TokenKind;
        const flags = rd.code[rd.p++]!;
        const cnt = rd.code[rd.p++]!;
        const ls = new Array<string>(cnt);
        const lsLow = new Array<string>(cnt);
        for (let j = 0; j < cnt; j++) {
          const v = rd.code[rd.p++]!;
          if (flags & F.LF_INLINE_BYTES) {
            const s = String.fromCharCode(v);
            ls[j] = s;
            lsLow[j] = v >= 65 && v <= 90 ? String.fromCharCode(v + 32) : s;
          } else {
            ls[j] = strings[v]!;
            lsLow[j] = stringsLower[v]!;
          }
        }
        const nextMask = flags & F.LF_HAS_NEXT_MASK ? masks[rd.code[rd.p++]!]! : F.EMPTY_MASK;
        ruleSubs[i] = lits.length;
        lits.push({ hdr, prevMask, trans, emit, flags, lits: ls, litsLower: lsLow, nextMask });
        break;
      }
      case F.OP_WORD: {
        const flags = rd.code[rd.p++]!;
        ruleTriggerMasks[i] = masks[rd.code[rd.p++]!]!;
        const contMask = masks[rd.code[rd.p++]!]!;
        const tIdx = rd.code[rd.p++]!;
        const tableIdx = tIdx === 0xff ? -1 : tIdx;
        const wordTransFold = tableIdx >= 0 && !!tableFolds[tableIdx];
        const fallbackKind: TokenKind =
          flags & F.WF_HAS_FALLBACK ? (rd.code[rd.p++]! as TokenKind) : TokenKind.Plain;
        let wtFirstMask = F.EMPTY_MASK;
        const wordTrans: F.VMWordTrans[] = [];
        if (flags & F.WF_HAS_WORD_TRANS) {
          const cnt = rd.code[rd.p++]!;
          if (cnt > 0) wtFirstMask = new Uint8Array(256);
          for (let j = 0; j < cnt; j++) {
            const word = strings[rd.code[rd.p++]!]!;
            wordTrans.push({ word, trans: readTrans(rd) });
            if (word.length > 0) {
              wtFirstMask[
                F.wtTag(word.charCodeAt(0) & 0xff, word.charCodeAt(word.length - 1) & 0xff, word.length, wordTransFold)
              ] = 1;
            }
          }
        }
        const kindTransKind: TokenKind =
          flags & F.WF_HAS_KIND_TRANS ? (rd.code[rd.p++]! as TokenKind) : TokenKind.Plain;
        const kindTrans = flags & F.WF_HAS_KIND_TRANS ? readTrans(rd) : F.STAY_TRANS;
        const nChecks = flags >>> 6;
        const checks = new Array<F.VMWordCheck>(nChecks);
        let checkPhases = 0;
        let checkWsMask = F.EMPTY_MASK;
        let checkAdjMask = F.EMPTY_MASK;
        for (let j = 0; j < nChecks; j++) {
          const chkHdr = rd.code[rd.p++]!;
          const when = chkHdr & 3;
          const consume = (chkHdr & F.WC_CONSUME) !== 0;
          const noSpace = (chkHdr & F.WC_NO_SPACE) !== 0;
          const kind = rd.code[rd.p++]! as TokenKind;
          const skipT = rd.code[rd.p++]!;
          const guard = masks[rd.code[rd.p++]!]!;
          const patOff = rd.code[rd.p++]! | (rd.code[rd.p++]! << 8);
          const trans = chkHdr & F.WC_HAS_TRANS ? readTrans(rd) : F.STAY_TRANS;
          checkPhases |= 1 << when;
          if (consume || noSpace) {
            if (checkAdjMask === F.EMPTY_MASK) checkAdjMask = new Uint8Array(129);
            unionMask(checkAdjMask, guard);
          } else {
            if (checkWsMask === F.EMPTY_MASK) checkWsMask = new Uint8Array(129);
            unionMask(checkWsMask, guard);
          }
          checks[j] = { when, kind, consume, noSpace, skipTable: skipT === 0xff ? -1 : skipT, guard, patOff, trans };
        }
        ruleSubs[i] = words.length;
        words.push({
          hdr, prevMask, trans, flags, contMask, tableIdx, wordTransFold, fallbackKind,
          wtFirstMask, wordTrans, kindTransKind, kindTrans, checks, checkPhases, checkWsMask, checkAdjMask,
        });
        break;
      }
      case F.OP_NUMBER: {
        const flags = rd.code[rd.p++]!;
        const suffixMask = flags & F.NF_HAS_SUFFIX ? masks[rd.code[rd.p++]!]! : F.EMPTY_MASK;
        const suffixPat = flags & F.NF_HAS_SUFFIX ? rd.code[rd.p++]! | (rd.code[rd.p++]! << 8) : 0;
        ruleSubs[i] = nums.length;
        nums.push({ hdr, prevMask, trans, flags, suffixMask, suffixPat });
        break;
      }
      case F.OP_QUOTED: {
        const quoteByte = rd.code[rd.p++]!;
        const emit = rd.code[rd.p++]! as TokenKind;
        const flags = rd.code[rd.p++]!;
        let prefix = "";
        if (flags & F.QF_HAS_PREFIX) {
          const sIdx = rd.code[rd.p++]!;
          prefix = (flags & F.QF_PREFIX_FOLD ? stringsLower[sIdx] : strings[sIdx])!;
        }
        const escFlags = flags & F.QF_HAS_ESC_FLAGS ? rd.code[rd.p++]! : 0;
        const quoteStr = String.fromCharCode(quoteByte);
        const tripleClose = flags & F.QF_TRIPLE ? quoteStr + quoteStr + quoteStr : "";
        ruleSubs[i] = quoted.length;
        quoted.push({ hdr, prevMask, trans, quoteByte, quoteStr, tripleClose, emit, flags, escFlags, prefix });
        break;
      }
      case F.OP_COMMENT: {
        const flags = rd.code[rd.p++]!;
        let open = "";
        let closeStr = "";
        let clits: string[] = [];
        if (flags & F.CF_BLOCK) {
          open = strings[rd.code[rd.p++]!]!;
          closeStr = strings[rd.code[rd.p++]!]!;
        } else {
          const cnt = rd.code[rd.p++]!;
          clits = new Array<string>(cnt);
          for (let j = 0; j < cnt; j++) clits[j] = strings[rd.code[rd.p++]!]!;
        }
        ruleSubs[i] = comments.length;
        comments.push({ hdr, prevMask, trans, flags, open, closeStr, lits: clits });
        break;
      }
      case F.OP_PAT: {
        ruleTriggerMasks[i] = masks[rd.code[rd.p++]!]!;
        const patOff = rd.code[rd.p++]! | (rd.code[rd.p++]! << 8);
        ruleSubs[i] = pats.length;
        pats.push({ hdr, prevMask, trans, patOff });
        break;
      }
    }
  }

  const isUncondSingleLit = (rIdx: number, b: number): boolean => {
    if (ruleOps[rIdx] !== F.OP_LIT) return false;
    const r = lits[ruleSubs[rIdx]!]!;
    if (
      (r.hdr & (F.HDR_AT_LINE_START | F.HDR_PREV_MASK)) !== 0 ||
      (r.flags & (F.LF_REQUIRE_SPACE_AFTER | F.LF_HAS_NEXT_MASK)) !== 0
    ) {
      return false;
    }
    const fold = (r.flags & F.LF_CASE_INSENSITIVE) !== 0;
    return r.lits.some((s) => s.length === 1 && sameByte(s.charCodeAt(0), b, fold));
  };

  const isFastIdent = (rIdx: number): boolean =>
    ruleOps[rIdx] === F.OP_WORD &&
    (ruleHdrs[rIdx]! & (F.HDR_AT_LINE_START | F.HDR_PREV_MASK)) === 0 &&
    (words[ruleSubs[rIdx]!]!.flags & F.WF_REQUIRE_TABLE_HIT) === 0;

  /** Returns 2 for atLineStart guard, 1 if 2nd-byte mask added to `out`, or 0 if unguardable. */
  const collectRuleGuard = (rIdx: number, b: number, out: Uint8Array): number => {
    const hdr = ruleHdrs[rIdx]!;
    if ((hdr & F.HDR_AT_LINE_START) !== 0) return 2;
    if ((hdr & F.HDR_PREV_MASK) !== 0) return 0;
    const sub = ruleSubs[rIdx]!;
    switch (ruleOps[rIdx]!) {
      case F.OP_LIT: {
        const r = lits[sub]!;
        if ((r.flags & F.LF_REQUIRE_SPACE_AFTER) !== 0) return 0;
        const fold = (r.flags & F.LF_CASE_INSENSITIVE) !== 0;
        let hit = false;
        for (const s of r.lits) {
          if (s.length === 0 || !sameByte(s.charCodeAt(0), b, fold)) continue;
          if (s.length >= 2) {
            forEachFold(s.charCodeAt(1), fold, (c) => (out[c] = 1));
            hit = true;
          } else if ((r.flags & F.LF_HAS_NEXT_MASK) !== 0) {
            unionMask(out, r.nextMask);
            hit = true;
          } else {
            return 0;
          }
        }
        return hit ? 1 : 0;
      }
      case F.OP_NUMBER:
        if ((nums[sub]!.flags & F.NF_DOT_LEADING) !== 0 && b === 46) {
          out.fill(1, 48, 58);
          return 1;
        }
        return 0;
      case F.OP_QUOTED: {
        const r = quoted[sub]!;
        if ((r.flags & F.QF_HAS_PREFIX) !== 0) {
          const fold = (r.flags & F.QF_PREFIX_FOLD) !== 0;
          if (r.prefix.length === 0 || !sameByte(r.prefix.charCodeAt(0), b, fold)) return 0;
          if (r.prefix.length >= 2) forEachFold(r.prefix.charCodeAt(1), fold, (c) => (out[c] = 1));
          else out[bucketOf(r.quoteByte)] = 1;
          return 1;
        }
        if ((r.flags & F.QF_TRIPLE) !== 0 && bucketOf(r.quoteByte) === b) {
          out[bucketOf(r.quoteByte)] = 1;
          return 1;
        }
        return 0;
      }
      case F.OP_COMMENT: {
        const r = comments[sub]!;
        if ((r.flags & F.CF_BLOCK) !== 0) {
          if (r.open.length < 2 || bucketOf(r.open.charCodeAt(0)) !== b) return 0;
          out[bucketOf(r.open.charCodeAt(1))] = 1;
          return 1;
        }
        let hit = false;
        for (const s of r.lits) {
          if (s.length === 0 || bucketOf(s.charCodeAt(0)) !== b) continue;
          if (s.length < 2) return 0;
          out[bucketOf(s.charCodeAt(1))] = 1;
          hit = true;
        }
        return hit ? 1 : 0;
      }
      default:
        return 0;
    }
  };

  const canGuardPrefix = (b: number, cs: readonly number[]) => {
    const out = new Uint8Array(129);
    let atLineStart = false;
    let hasMaskBits = false;
    for (let i = 0; i < cs.length - 1; i++) {
      const k = collectRuleGuard(cs[i]!, b, out);
      if (k === 0) return undefined;
      if (k === 2) atLineStart = true;
      else hasMaskBits = true;
    }
    return { mask: hasMaskBits ? out : F.EMPTY_MASK, atLineStart };
  };

  const maxDirect = F.ACT_CHAIN_BASE - F.ACT_DIRECT_BASE;
  const maxGuards = F.ACT_DIRECT_BASE - F.ACT_GUARD_BASE;
  const maxSingle = F.ACT_GUARD_BASE - F.ACT_EMIT_TRANS_BASE;

  const modes = new Array<F.CompiledMode>(numModes);
  for (let mi = 0; mi < numModes; mi++) {
    const mflags = rd.code[rd.p++]!;
    const skipSpaces = (mflags & F.MF_SKIP_SPACES) !== 0;
    const defaultKind: TokenKind =
      mflags & F.MF_HAS_DEFAULT_KIND ? (rd.code[rd.p++]! as TokenKind) : TokenKind.Plain;
    const newlineTr = mflags & F.MF_HAS_NEWLINE_TRANS ? readTrans(rd) : F.STAY_TRANS;
    const defaultTr = mflags & F.MF_HAS_DEFAULT_TRANS ? readTrans(rd) : F.STAY_TRANS;
    const numModeRules = rd.code[rd.p++]!;

    const cands: number[][] = Array.from({ length: 129 }, () => []);
    const addCand = (b: number, rIdx: number): void => {
      const cs = cands[b]!;
      if (cs.length > 0 && (cs[cs.length - 1] === rIdx || isUncondSingleLit(cs[cs.length - 1]!, b))) return;
      cs.push(rIdx);
    };

    for (let ri = 0; ri < numModeRules; ri++) {
      const rIdx = rd.code[rd.p++]!;
      const sub = ruleSubs[rIdx]!;
      switch (ruleOps[rIdx]!) {
        case F.OP_LIT: {
          const r = lits[sub]!;
          const fold = (r.flags & F.LF_CASE_INSENSITIVE) !== 0;
          for (const s of r.lits) if (s.length > 0) forEachFold(s.charCodeAt(0), fold, (b) => addCand(b, rIdx));
          break;
        }
        case F.OP_WORD:
        case F.OP_PAT: {
          const tm = ruleTriggerMasks[rIdx]!;
          for (let b = 0; b < 129; b++) if (tm[b]) addCand(b, rIdx);
          break;
        }
        case F.OP_NUMBER:
          if (nums[sub]!.flags & F.NF_DOT_LEADING) addCand(46, rIdx);
          else for (let b = 48; b <= 57; b++) addCand(b, rIdx);
          break;
        case F.OP_QUOTED: {
          const r = quoted[sub]!;
          if (r.flags & F.QF_HAS_PREFIX && r.prefix.length > 0) {
            forEachFold(r.prefix.charCodeAt(0), (r.flags & F.QF_PREFIX_FOLD) !== 0, (b) => addCand(b, rIdx));
          } else {
            addCand(bucketOf(r.quoteByte), rIdx);
          }
          break;
        }
        case F.OP_COMMENT: {
          const r = comments[sub]!;
          if (r.flags & F.CF_BLOCK) {
            if (r.open.length > 0) addCand(bucketOf(r.open.charCodeAt(0)), rIdx);
          } else {
            for (const s of r.lits) if (s.length > 0) addCand(bucketOf(s.charCodeAt(0)), rIdx);
          }
          break;
        }
      }
    }

    let fastIdentIdx = -1;
    let guardedIdentIdx = -1;
    for (let b = 0; b < 129; b++) {
      const cs = cands[b]!;
      if (cs.length === 1 && isFastIdent(cs[0]!)) {
        fastIdentIdx = cs[0]!;
        break;
      }
      if (guardedIdentIdx < 0 && cs.length >= 2 && isFastIdent(cs[cs.length - 1]!) && canGuardPrefix(b, cs) !== undefined) {
        guardedIdentIdx = cs[cs.length - 1]!;
      }
    }
    if (fastIdentIdx < 0) fastIdentIdx = guardedIdentIdx;

    const mergeWSNL = skipSpaces && cands[10]!.length === 0 && newlineTr.op === F.TR_STAY;
    const fastSingle: F.FastSingleLit[] = [];
    const guards: F.FastGuard[] = [];
    const chains: Uint8Array[] = [];
    const chainMap = new Map<string, number>();
    const internChain = (cs: readonly number[]): number => {
      const key = cs.join(",");
      let idx = chainMap.get(key);
      if (idx === undefined) {
        idx = chains.length;
        chains.push(Uint8Array.from(cs));
        chainMap.set(key, idx);
      }
      return idx;
    };
    const tryPlaceGuard = (b: number, cs: readonly number[], fbEmit: number, fbTr: F.VMTrans): number => {
      const gp = canGuardPrefix(b, cs);
      if (gp === undefined) return -1;
      const prefix = cs.slice(0, -1);
      const existing = chainMap.get(prefix.join(","));
      if (existing !== undefined) {
        for (let gi = 0; gi < guards.length; gi++) {
          const g = guards[gi]!;
          if (
            g.atLineStart === gp.atLineStart &&
            g.chainIdx === existing &&
            g.fallbackEmit === fbEmit &&
            transEq(g.fallbackTrans, fbTr) &&
            masksEqual(g.mask, gp.mask)
          ) {
            return gi;
          }
        }
      }
      if (guards.length >= maxGuards) return -1;
      const gi = guards.length;
      guards.push({ mask: gp.mask, atLineStart: gp.atLineStart, chainIdx: existing ?? internChain(prefix), fallbackEmit: fbEmit, fallbackTrans: fbTr });
      return gi;
    };

    const action = new Uint8Array(129);
    for (let b = 0; b < 129; b++) {
      const cs = cands[b]!;
      if (cs.length === 0) {
        if (b === 10) {
          action[b] = mergeWSNL
            ? F.ACT_SKIP_WS_NL
            : newlineTr.op === F.TR_STAY && defaultKind !== TokenKind.Plain && defaultTr.op === F.TR_STAY
              ? F.ACT_DEFAULT_RUN
              : F.ACT_NEWLINE;
        } else if (skipSpaces && (b === 32 || b === 9 || b === 13)) {
          action[b] = mergeWSNL ? F.ACT_SKIP_WS_NL : F.ACT_SKIP_WS;
        } else if (defaultTr.op === F.TR_POP_RECONSUME || defaultTr.op === F.TR_SET_RECONSUME) {
          action[b] = F.ACT_POP_RECONSUME;
        } else {
          action[b] = F.ACT_DEFAULT_RUN;
        }
      } else if (cs.length === 1) {
        const rIdx = cs[0]!;
        if (rIdx === fastIdentIdx) {
          action[b] = F.ACT_IDENT;
        } else if (ruleOps[rIdx] === F.OP_LIT && isPlainSingleLit(lits[ruleSubs[rIdx]!]!, b)) {
          const r = lits[ruleSubs[rIdx]!]!;
          if (r.trans.op === F.TR_STAY && r.emit !== TokenKind.Plain) {
            action[b] = F.ACT_EMIT_SINGLE_BASE + r.emit;
          } else {
            let slot = fastSingle.findIndex((s) => s.emit === r.emit && transEq(s.trans, r.trans));
            if (slot < 0 && fastSingle.length < maxSingle) {
              slot = fastSingle.length;
              fastSingle.push({ emit: r.emit, trans: r.trans });
            }
            action[b] = slot >= 0 ? F.ACT_EMIT_TRANS_BASE + slot : rIdx < maxDirect ? F.ACT_DIRECT_BASE + rIdx : F.ACT_CHAIN_BASE + internChain(cs);
          }
        } else {
          action[b] = rIdx < maxDirect ? F.ACT_DIRECT_BASE + rIdx : F.ACT_CHAIN_BASE + internChain(cs);
        }
      } else {
        const lastIdx = cs[cs.length - 1]!;
        let gi = -1;
        if (lastIdx === fastIdentIdx) {
          gi = tryPlaceGuard(b, cs, F.GUARD_FALLBACK_IDENT, F.STAY_TRANS);
        } else if (ruleOps[lastIdx] === F.OP_LIT && isPlainSingleLit(lits[ruleSubs[lastIdx]!]!, b)) {
          const last = lits[ruleSubs[lastIdx]!]!;
          gi = tryPlaceGuard(b, cs, last.emit, last.trans);
        }
        action[b] = gi >= 0 ? F.ACT_GUARD_BASE + gi : F.ACT_CHAIN_BASE + internChain(cs);
      }
    }

    let defaultStopCnt = action[0x80] !== F.ACT_DEFAULT_RUN ? 4 : 0;
    let defaultStop0 = 0;
    let defaultStop1 = 0;
    let defaultStop2 = 0;
    if (defaultStopCnt === 0) {
      for (let b = 0; b < 0x80; b++) {
        if (action[b] !== F.ACT_DEFAULT_RUN) {
          if (defaultStopCnt === 0) defaultStop0 = b;
          else if (defaultStopCnt === 1) defaultStop1 = b;
          else if (defaultStopCnt === 2) defaultStop2 = b;
          if (++defaultStopCnt > 3) break;
        }
      }
    }

    modes[mi] = {
      action, guards, chains, defaultKind, newlineTr, defaultTr,
      fastIdent: fastIdentIdx >= 0 ? words[ruleSubs[fastIdentIdx]!]! : undefined,
      fastSingle, defaultStopCnt, defaultStop0, defaultStop1, defaultStop2,
      defaultStop0Str: defaultStopCnt === 1 ? String.fromCharCode(defaultStop0) : "",
    };
  }

  return {
    tables, strings, stringsLower, masks, patCode, ruleOps, ruleSubs,
    lits, words, nums, quoted, comments, pats, modes,
    embeds: embedsFn ? embedsFn() : [],
    startMode,
  };
}

/** Declares a lazily decoded VM-backed Grammar singleton with compact positional arguments. */
export function defineVMGrammar(
  name: string,
  pool: () => F.CompiledPool,
  code: string,
  tables?: string | readonly string[],
  aliases?: string,
  embeds?: () => ReadonlyArray<() => Grammar>,
  startMode?: number,
): () => Grammar {
  let cached: Grammar | undefined;
  return () => {
    if (cached === undefined) {
      const cm = compileVM(pool, code, tables, embeds, startMode);
      const aliasList = aliases ? aliases.split(" ") : [];
      cached = new Grammar(name, (src, e) => scanVM(src, cm, e), ...aliasList);
    }
    return cached;
  };
}
