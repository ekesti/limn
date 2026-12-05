import { decodeBase64 } from "../base64.js";
import { Grammar } from "../engine.js";
import { TokenKind } from "../token.js";
import { WordTable } from "../wordtable.js";
import {
  CF_BLOCK,
  type CommentRule,
  type CompiledMode,
  type CompiledPool,
  type CompiledVM,
  EMPTY_MASK,
  type FastLitGuard,
  type FastSingleLit,
  HDR_PREV_MASK,
  HDR_TRANS,
  LF_HAS_NEXT_MASK,
  type LitRule,
  makeMask,
  MF_HAS_DEFAULT_KIND,
  MF_HAS_DEFAULT_TRANS,
  MF_HAS_FAST_IDENT,
  MF_HAS_FAST_NUM,
  MF_HAS_FAST_QUOTED,
  MF_HAS_IDENT_GUARD,
  MF_HAS_LIT_GUARD,
  MF_HAS_NEWLINE_TRANS,
  NF_HAS_SUFFIX,
  type NumRule,
  OP_COMMENT,
  OP_LIT,
  OP_NUMBER,
  OP_PAT,
  OP_QUOTED,
  OP_SHARED_REF,
  OP_SHARED_REF_TRANS,
  OP_WORD,
  type PatRule,
  QF_HAS_ESC_FLAGS,
  QF_HAS_PREFIX,
  QF_MULTILINE,
  QF_PREFIX_FOLD,
  type QuotedRule,
  STAY_TRANS,
  TR_POP_RECONSUME,
  TR_PUSH,
  TR_PUSH_RET,
  TR_STAY,
  type VMTrans,
  type VMWordCheck,
  type VMWordTrans,
  WF_HAS_FALLBACK,
  WF_HAS_KIND_TRANS,
  WF_HAS_WORD_TRANS,
  type WordRule,
  wtTag,
} from "./format.js";
import { quoteStopMask } from "./quoted.js";
import { scanVM } from "./scan.js";

interface Reader {
  readonly code: Uint8Array;
  p: number;
}

function readTrans(rd: Reader): VMTrans {
  let op = rd.code[rd.p++]!;
  if (op === TR_STAY || op === TR_POP_RECONSUME) {
    return { op, mode: 0, retMode: 0xff };
  }
  const mode = rd.code[rd.p++]!;
  let retMode = 0xff;
  if (op === TR_PUSH_RET) {
    retMode = rd.code[rd.p++]!;
    op = TR_PUSH;
  }
  return { op, mode, retMode };
}

function readWordTrans(rd: Reader, strs: readonly string[]): VMWordTrans[] {
  const cnt = rd.code[rd.p++]!;
  const wt: VMWordTrans[] = [];
  for (let i = 0; i < cnt; i++) {
    const word = strs[rd.code[rd.p++]!]!;
    const trans = readTrans(rd);
    wt.push({ word, trans });
  }
  return wt;
}

/** Lazily decodes and caches a group-shared pool singleton. */
export function oncePool(
  strings: readonly string[],
  masks: readonly string[],
  patCode?: string,
  ruleCode?: string,
): () => CompiledPool {
  let cached: CompiledPool | undefined;
  return () => {
    if (cached === undefined) {
      cached = {
        strings,
        stringsLower: strings.map((s) => s.toLowerCase()),
        masks: masks.map(makeMask),
        patCode: patCode ? decodeBase64(patCode) : EMPTY_MASK,
        ruleCode: ruleCode ? decodeBase64(ruleCode) : EMPTY_MASK,
      };
    }
    return cached;
  };
}

function parseWordTableBody(body: string, foldCase: boolean): WordTable {
  const parts = body.split("\n");
  const groups: Array<{ kind: TokenKind; words: string }> = [];
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i]!;
    const sp = line.indexOf(" ");
    if (sp > 0) {
      groups.push({ kind: Number(line.slice(0, sp)) as TokenKind, words: line.slice(sp + 1) });
    }
  }
  return new WordTable(foldCase, ...groups);
}

function compileVM(
  poolFn: () => CompiledPool,
  codeStr: string,
  rawTables?: string | readonly string[],
  embedsFn?: () => ReadonlyArray<() => Grammar>,
  startMode = 0,
  parentCodeStr?: string,
): CompiledVM {
  const tableList =
    rawTables === undefined ? [] : typeof rawTables === "string" ? [rawTables] : rawTables;
  const tables: WordTable[] = new Array(tableList.length);
  const tableFolds: boolean[] = new Array(tableList.length);
  const rawBodies: Array<string | undefined> = new Array(tableList.length);
  const resolveRaw = (idx: number): string => {
    const cached = rawBodies[idx];
    if (cached !== undefined) return cached;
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
    tables[i] = parseWordTableBody(resolveRaw(i), tableFolds[i]!);
  }
  const pool = poolFn();
  const strings = pool.strings;
  const stringsLower = pool.stringsLower;
  const masks = pool.masks;
  const patCode = pool.patCode;
  const hasParent = parentCodeStr !== undefined && parentCodeStr.length > 0;
  const pRd: Reader | undefined = hasParent
    ? { code: decodeBase64(parentCodeStr), p: 0 }
    : undefined;
  const rd: Reader = {
    code: decodeBase64(codeStr),
    p: 0,
  };

  const parentNumRules = pRd ? pRd.code[pRd.p++]! : 0;
  const parentNumModes = pRd ? pRd.code[pRd.p++]! : 0;
  const numRules = rd.code[rd.p++]!;
  const numModes = rd.code[rd.p++]!;

  const ruleOps = new Uint8Array(numRules);
  const ruleSubs = new Uint8Array(numRules);
  const litRules: LitRule[] = [];
  const wordRules: WordRule[] = [];
  const numRulesArr: NumRule[] = [];
  const quotedRules: QuotedRule[] = [];
  const commentRules: CommentRule[] = [];
  const patRules: PatRule[] = [];

  const decodeRule = (rRd: Reader, i: number, overwrite: boolean): void => {
    let op = rRd.code[rRd.p++]!;
    let srcRd = rRd;
    let trans = STAY_TRANS;
    let hasTransOverride = false;
    if (op === OP_SHARED_REF || op === OP_SHARED_REF_TRANS) {
      const off = rRd.code[rRd.p++]! | (rRd.code[rRd.p++]! << 8);
      if (op === OP_SHARED_REF_TRANS) trans = readTrans(rRd);
      hasTransOverride = true;
      srcRd = { code: pool.ruleCode, p: off };
      op = srcRd.code[srcRd.p++]!;
    }
    const hdr = srcRd.code[srcRd.p++]!;
    const prevMask = hdr & HDR_PREV_MASK ? masks[srcRd.code[srcRd.p++]!]! : EMPTY_MASK;
    if (!hasTransOverride && hdr & HDR_TRANS) trans = readTrans(srcRd);

    const sameOp = overwrite && ruleOps[i] === op;
    ruleOps[i] = op;
    const store = <T>(arr: T[], r: T): void => {
      if (sameOp) arr[ruleSubs[i]!] = r;
      else {
        ruleSubs[i] = arr.length;
        arr.push(r);
      }
    };
    switch (op) {
      case OP_LIT: {
        const emit = srcRd.code[srcRd.p++]! as TokenKind;
        const flags = srcRd.code[srcRd.p++]!;
        const cnt = srcRd.code[srcRd.p++]!;
        const lits = new Array<string>(cnt);
        const litsLower = new Array<string>(cnt);
        for (let j = 0; j < cnt; j++) {
          const sIdx = srcRd.code[srcRd.p++]!;
          lits[j] = strings[sIdx]!;
          litsLower[j] = stringsLower[sIdx]!;
        }
        const nextMask = flags & LF_HAS_NEXT_MASK ? masks[srcRd.code[srcRd.p++]!]! : EMPTY_MASK;
        store(litRules, { hdr, prevMask, trans, emit, flags, lits, litsLower, nextMask });
        break;
      }
      case OP_WORD: {
        const flags = srcRd.code[srcRd.p++]!;
        const contMask = masks[srcRd.code[srcRd.p++]!]!;
        const tIdx = srcRd.code[srcRd.p++]!;
        const tableIdx = tIdx === 0xff ? -1 : tIdx;
        const wordTransFold = tableIdx >= 0 && tableIdx < tableFolds.length && !!tableFolds[tableIdx];
        const fallbackKind: TokenKind =
          flags & WF_HAS_FALLBACK ? (srcRd.code[srcRd.p++]! as TokenKind) : TokenKind.Plain;
        let wtFirstMask: Uint8Array = EMPTY_MASK;
        let wordTrans: VMWordTrans[] = [];
        if (flags & WF_HAS_WORD_TRANS) {
          wordTrans = readWordTrans(srcRd, strings);
          if (wordTrans.length > 0) {
            wtFirstMask = new Uint8Array(256);
            for (const wt of wordTrans) {
              const wlen = wt.word.length;
              if (wlen === 0) continue;
              const tag = wtTag(
                wt.word.charCodeAt(0) & 0xff,
                wt.word.charCodeAt(wlen - 1) & 0xff,
                wlen,
                wordTransFold,
              );
              wtFirstMask[tag] = 1;
            }
          }
        }
        let kindTransKind: TokenKind = TokenKind.Plain;
        let kindTrans = STAY_TRANS;
        if (flags & WF_HAS_KIND_TRANS) {
          kindTransKind = srcRd.code[srcRd.p++]! as TokenKind;
          kindTrans = readTrans(srcRd);
        }
        const nChecks = flags >>> 6;
        let checks: VMWordCheck[] = [];
        if (nChecks > 0) {
          checks = new Array<VMWordCheck>(nChecks);
          for (let j = 0; j < nChecks; j++) {
            const chkHdr = srcRd.code[srcRd.p++]!;
            const kind = srcRd.code[srcRd.p++]! as TokenKind;
            const skipT = srcRd.code[srcRd.p++]!;
            const guard = masks[srcRd.code[srcRd.p++]!]!;
            const cPatOff = srcRd.code[srcRd.p++]! | (srcRd.code[srcRd.p++]! << 8);
            checks[j] = {
              when: chkHdr & 3,
              kind,
              consume: (chkHdr & 4) !== 0,
              noSpace: (chkHdr & 8) !== 0,
              skipTable: skipT === 0xff ? -1 : skipT,
              guard,
              patOff: cPatOff,
            };
          }
        }
        store(wordRules, {
          hdr,
          prevMask,
          trans,
          flags,
          contMask,
          tableIdx,
          wordTransFold,
          fallbackKind,
          wtFirstMask,
          wordTrans,
          kindTransKind,
          kindTrans,
          checks,
        });
        break;
      }
      case OP_NUMBER: {
        const flags = srcRd.code[srcRd.p++]!;
        let suffixMask: Uint8Array = EMPTY_MASK;
        let suffixPat = 0;
        if (flags & NF_HAS_SUFFIX) {
          suffixMask = masks[srcRd.code[srcRd.p++]!]!;
          suffixPat = srcRd.code[srcRd.p++]! | (srcRd.code[srcRd.p++]! << 8);
        }
        store(numRulesArr, { hdr, prevMask, trans, flags, suffixMask, suffixPat });
        break;
      }
      case OP_QUOTED: {
        const quoteByte = srcRd.code[srcRd.p++]!;
        const emit = srcRd.code[srcRd.p++]! as TokenKind;
        const flags = srcRd.code[srcRd.p++]!;
        let prefix = "";
        if (flags & QF_HAS_PREFIX) {
          const sIdx = srcRd.code[srcRd.p++]!;
          prefix = (flags & QF_PREFIX_FOLD ? stringsLower[sIdx] : strings[sIdx])!;
        }
        const escFlags = flags & QF_HAS_ESC_FLAGS ? srcRd.code[srcRd.p++]! : 0;
        const stopMask = quoteStopMask(quoteByte, (flags & QF_MULTILINE) !== 0);
        store(quotedRules, { hdr, prevMask, trans, quoteByte, emit, flags, escFlags, stopMask, prefix });
        break;
      }
      case OP_COMMENT: {
        const flags = srcRd.code[srcRd.p++]!;
        let open = "";
        let closeStr = "";
        let lits: string[] = [];
        if (flags & CF_BLOCK) {
          open = strings[srcRd.code[srcRd.p++]!]!;
          closeStr = strings[srcRd.code[srcRd.p++]!]!;
        } else {
          const cnt = srcRd.code[srcRd.p++]!;
          lits = new Array<string>(cnt);
          for (let j = 0; j < cnt; j++) lits[j] = strings[srcRd.code[srcRd.p++]!]!;
        }
        store(commentRules, { hdr, prevMask, trans, flags, open, closeStr, lits });
        break;
      }
      case OP_PAT: {
        const patOff = srcRd.code[srcRd.p++]! | (srcRd.code[srcRd.p++]! << 8);
        store(patRules, { hdr, prevMask, trans, patOff });
        break;
      }
    }
  };

  if (pRd) {
    for (let i = 0; i < parentNumRules; i++) decodeRule(pRd, i, false);
    const nRulePatches = rd.code[rd.p++]!;
    for (let k = 0; k < nRulePatches; k++) {
      const idx = rd.code[rd.p++]!;
      decodeRule(rd, idx, idx < parentNumRules);
    }
  } else {
    for (let i = 0; i < numRules; i++) decodeRule(rd, i, false);
  }

  const modes: CompiledMode[] = new Array<CompiledMode>(numModes);
  const decodeMode = (mRd: Reader): CompiledMode => {
    const mflags = mRd.code[mRd.p++]!;
    const defaultKind: TokenKind =
      mflags & MF_HAS_DEFAULT_KIND
        ? (mRd.code[mRd.p++]! as TokenKind)
        : TokenKind.Plain;
    const newlineTr = mflags & MF_HAS_NEWLINE_TRANS ? readTrans(mRd) : STAY_TRANS;
    const defaultTr = mflags & MF_HAS_DEFAULT_TRANS ? readTrans(mRd) : STAY_TRANS;

    let fastIdent: WordRule | undefined;
    if (mflags & MF_HAS_FAST_IDENT) {
      fastIdent = wordRules[ruleSubs[mRd.code[mRd.p++]!]!]!;
    }

    let identGuardMask: Uint8Array = EMPTY_MASK;
    let guardChain: Uint8Array = EMPTY_MASK;
    if (mflags & MF_HAS_IDENT_GUARD) {
      identGuardMask = masks[mRd.code[mRd.p++]!]!;
      const cnt = mRd.code[mRd.p++]!;
      if (cnt & 0x80) {
        guardChain = modes[cnt & 0x7f]!.guardChain;
      } else {
        guardChain = new Uint8Array(256);
        for (let j = 0; j < cnt; j++) {
          const b = mRd.code[mRd.p++]!;
          guardChain[b] = mRd.code[mRd.p++]!;
        }
      }
    }

    let litGuards: readonly FastLitGuard[] = [];
    if (mflags & MF_HAS_LIT_GUARD) {
      const cnt = mRd.code[mRd.p++]!;
      if (cnt & 0x80) {
        const base = modes[cnt & 0x7f]!;
        guardChain = base.guardChain;
        litGuards = base.litGuards;
      } else {
        if (guardChain === EMPTY_MASK) guardChain = new Uint8Array(256);
        const lgs: FastLitGuard[] = [];
        for (let j = 0; j < cnt; j++) {
          const b = mRd.code[mRd.p++]!;
          const mask = masks[mRd.code[mRd.p++]!]!;
          const chainIdx = mRd.code[mRd.p++]!;
          const emit = mRd.code[mRd.p++]! as TokenKind;
          const trans = readTrans(mRd);
          guardChain[b] = j;
          lgs.push({ mask, chainIdx, emit, trans });
        }
        litGuards = lgs;
      }
    }

    let fastQuoted0: QuotedRule | undefined;
    let fastQuoted1: QuotedRule | undefined;
    if (mflags & MF_HAS_FAST_QUOTED) {
      const cnt = mRd.code[mRd.p++]!;
      for (let j = 0; j < cnt; j++) {
        const qr = quotedRules[ruleSubs[mRd.code[mRd.p++]!]!]!;
        if (j === 0) fastQuoted0 = qr;
        else fastQuoted1 = qr;
      }
    }

    let numTrans = STAY_TRANS;
    let numSuffixPat = 0;
    let numSuffixGuard: Uint8Array = EMPTY_MASK;
    if (mflags & MF_HAS_FAST_NUM) {
      const nflags = mRd.code[mRd.p++]!;
      if (nflags & 1) numTrans = readTrans(mRd);
      if (nflags & 2) {
        numSuffixGuard = masks[mRd.code[mRd.p++]!]!;
        numSuffixPat = mRd.code[mRd.p++]! | (mRd.code[mRd.p++]! << 8);
      }
    }

    const slByte = mRd.code[mRd.p++]!;
    let fastSingle: readonly FastSingleLit[];
    if ((slByte & 0xc0) === 0xc0) {
      const base = modes[slByte & 0x3f]!.fastSingle;
      const newLen = mRd.code[mRd.p++]!;
      const nPatches = mRd.code[mRd.p++]!;
      const sls = new Array<FastSingleLit>(newLen);
      for (let j = 0; j < newLen && j < base.length; j++) sls[j] = base[j]!;
      for (let j = 0; j < nPatches; j++) {
        const idx = mRd.code[mRd.p++]!;
        const emit = mRd.code[mRd.p++]! as TokenKind;
        sls[idx] = { emit, trans: readTrans(mRd) };
      }
      fastSingle = sls;
    } else if (slByte & 0x80) {
      fastSingle = modes[slByte & 0x3f]!.fastSingle;
    } else {
      const sls = new Array<FastSingleLit>(slByte);
      for (let j = 0; j < slByte; j++) {
        const emit = mRd.code[mRd.p++]! as TokenKind;
        sls[j] = { emit, trans: readTrans(mRd) };
      }
      fastSingle = sls;
    }

    const chByte = mRd.code[mRd.p++]!;
    let chains: readonly Uint8Array[];
    if ((chByte & 0xc0) === 0xc0) {
      const base = modes[chByte & 0x3f]!.chains;
      const newLen = mRd.code[mRd.p++]!;
      const nPatches = mRd.code[mRd.p++]!;
      const chs = new Array<Uint8Array>(newLen);
      for (let j = 0; j < newLen && j < base.length; j++) chs[j] = base[j]!;
      for (let j = 0; j < nPatches; j++) {
        const idx = mRd.code[mRd.p++]!;
        const clen = mRd.code[mRd.p++]!;
        const arr = new Uint8Array(clen);
        for (let k = 0; k < clen; k++) arr[k] = mRd.code[mRd.p++]!;
        chs[idx] = arr;
      }
      chains = chs;
    } else if (chByte & 0x80) {
      chains = modes[chByte & 0x3f]!.chains;
    } else {
      const chs = new Array<Uint8Array>(chByte);
      for (let j = 0; j < chByte; j++) {
        const clen = mRd.code[mRd.p++]!;
        const arr = new Uint8Array(clen);
        for (let k = 0; k < clen; k++) arr[k] = mRd.code[mRd.p++]!;
        chs[j] = arr;
      }
      chains = chs;
    }

    const action = new Uint8Array(256);
    if (mRd.code[mRd.p] === 0) {
      const baseIdx = mRd.code[mRd.p + 1]!;
      const nPatches = mRd.code[mRd.p + 2]!;
      mRd.p += 3;
      action.set(modes[baseIdx]!.action);
      for (let j = 0; j < nPatches; j++) {
        action[mRd.code[mRd.p]!] = mRd.code[mRd.p + 1]!;
        mRd.p += 2;
      }
    } else {
      for (let b = 0; b < 256; ) {
        const cnt = mRd.code[mRd.p++]!;
        const val = mRd.code[mRd.p++]!;
        action.fill(val, b, b + cnt);
        b += cnt;
      }
    }

    return {
      action,
      guardChain,
      identGuardMask,
      litGuards,
      chains,
      defaultKind,
      newlineTr,
      defaultTr,
      numTrans,
      numSuffixPat,
      numSuffixGuard,
      fastIdent,
      fastQuoted0,
      fastQuoted1,
      fastSingle,
    };
  };

  if (pRd) {
    for (let mi = 0; mi < parentNumModes; mi++) modes[mi] = decodeMode(pRd);
    const nModePatches = rd.code[rd.p++]!;
    for (let k = 0; k < nModePatches; k++) {
      const idx = rd.code[rd.p++]!;
      modes[idx] = decodeMode(rd);
    }
  } else {
    for (let mi = 0; mi < numModes; mi++) modes[mi] = decodeMode(rd);
  }

  return {
    tables,
    strings,
    stringsLower,
    masks,
    patCode,
    ruleOps,
    ruleSubs,
    lits: litRules,
    words: wordRules,
    nums: numRulesArr,
    quoted: quotedRules,
    comments: commentRules,
    pats: patRules,
    modes,
    embeds: embedsFn ? embedsFn() : [],
    startMode,
  };
}

/** Declares a lazily decoded VM-backed Grammar singleton with compact positional arguments. */
export function defineVMGrammar(
  name: string,
  pool: () => CompiledPool,
  code: string,
  tables?: string | readonly string[],
  aliases?: string,
  embeds?: () => ReadonlyArray<() => Grammar>,
  startMode?: number,
  parentCode?: string,
): () => Grammar {
  let cached: Grammar | undefined;
  return () => {
    if (cached === undefined) {
      const cm = compileVM(pool, code, tables, embeds, startMode, parentCode);
      const aliasList = aliases ? aliases.split(" ") : [];
      cached = new Grammar(name, (src, e) => scanVM(src, cm, e), ...aliasList);
    }
    return cached;
  };
}
