import { decodeBase64 } from "../base64.js";
import { Grammar } from "../engine.js";
import { TokenKind } from "../token.js";
import { WordTable } from "../wordtable.js";
import {
  ACT_IDENT_FAST,
  ACT_IDENT_SIMPLE,
  CF_BLOCK,
  CF_HAS_TABLE,
  type CompiledMode,
  type CompiledVM,
  DISABLED_FAST_IDENT,
  DISABLED_FAST_QUOTED,
  EMPTY_MASK,
  type FastIdentInfo,
  type FastLitGuard,
  type FastQuotedInfo,
  type FastSingleLit,
  HDR_PREV_MASK,
  HDR_TRANS,
  LF_HAS_NEXT_MASK,
  makeMask,
  MF_HAS_DEFAULT_KIND,
  MF_HAS_DEFAULT_TRANS,
  MF_HAS_FAST_IDENT,
  MF_HAS_FAST_QUOTED,
  MF_HAS_IDENT_GUARD,
  MF_HAS_LIT_GUARD,
  MF_HAS_NEWLINE_TRANS,
  MF_HAS_FAST_NUM,
  NF_HAS_SUFFIX,
  OP_COMMENT,
  OP_LIT,
  OP_NUMBER,
  OP_PAT,
  OP_QUOTED,
  OP_WORD,
  QESC_BACKSLASH,
  QESC_BACKSLASH_SKIP,
  QF_ESC_MASK,
  QF_HAS_PREFIX,
  QF_MULTILINE,
  QF_PREFIX_FOLD,
  STAY_TRANS,
  TR_POP_RECONSUME,
  TR_PUSH,
  TR_PUSH_RET,
  TR_STAY,
  type VMRule,
  type VMSpec,
  type VMTrans,
  type VMWordCheck,
  type VMWordTrans,
  WF_CALL_PAREN,
  WF_HAS_FALLBACK,
  WF_HAS_KIND_TRANS,
  WF_HAS_WORD_TRANS,
  wtTag,
} from "./format.js";
import { scanVM } from "./scan.js";

interface Reader {
  readonly code: Uint8Array | readonly number[];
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

function compileVM(spec: VMSpec): CompiledVM {
  const tables: WordTable[] = (spec.tables ?? []).map(
    (ts) =>
      new WordTable(
        !!ts.foldCase,
        ...ts.groups.map((g) => ({ kind: g.kind as TokenKind, words: g.words })),
      ),
  );
  const strings = spec.strings ?? [];
  const stringsLower = strings.map((s) => s.toLowerCase());
  const masks = (spec.masks ?? []).map(makeMask);
  const patCode =
    spec.patCode === undefined
      ? new Uint8Array(0)
      : typeof spec.patCode === "string"
        ? decodeBase64(spec.patCode)
        : Uint8Array.from(spec.patCode);
  const rd: Reader = {
    code: typeof spec.code === "string" ? decodeBase64(spec.code) : spec.code,
    p: 0,
  };

  const numRules = rd.code[rd.p++]!;
  const numModes = rd.code[rd.p++]!;

  const rules: VMRule[] = [];
  for (let i = 0; i < numRules; i++) {
    const op = rd.code[rd.p++]!;
    const hdr = rd.code[rd.p++]!;
    const prevMask = hdr & HDR_PREV_MASK ? masks[rd.code[rd.p++]!]! : EMPTY_MASK;
    const trans = hdr & HDR_TRANS ? readTrans(rd) : STAY_TRANS;

    let emit: TokenKind = TokenKind.Plain;
    let sub8 = 0;
    let lits: string[] = [];
    let litsLower: string[] = [];
    let nextMask: Uint8Array = EMPTY_MASK;
    let contMask: Uint8Array = EMPTY_MASK;
    let tableIdx = -1;
    let wordTransFold = false;
    let fallbackKind: TokenKind = TokenKind.Plain;
    let wordTrans: VMWordTrans[] = [];
    let kindTransKind: TokenKind = TokenKind.Plain;
    let kindTrans = STAY_TRANS;
    let checks: VMWordCheck[] = [];
    let quoteByte = 0;
    let open = "";
    let closeStr = "";
    let patOff = 0;

    switch (op) {
      case OP_LIT: {
        emit = rd.code[rd.p++]! as TokenKind;
        sub8 = rd.code[rd.p++]!;
        const cnt = rd.code[rd.p++]!;
        lits = new Array<string>(cnt);
        litsLower = new Array<string>(cnt);
        for (let j = 0; j < cnt; j++) {
          const s = strings[rd.code[rd.p++]!]!;
          lits[j] = s;
          litsLower[j] = s.toLowerCase();
        }
        if (sub8 & LF_HAS_NEXT_MASK) nextMask = masks[rd.code[rd.p++]!]!;
        break;
      }
      case OP_WORD: {
        sub8 = rd.code[rd.p++]!;
        contMask = masks[rd.code[rd.p++]!]!;
        const tIdx = rd.code[rd.p++]!;
        if (tIdx !== 0xff) {
          tableIdx = tIdx;
          wordTransFold = !!spec.tables?.[tIdx]?.foldCase;
        }
        if (sub8 & WF_HAS_FALLBACK) fallbackKind = rd.code[rd.p++]! as TokenKind;
        if (sub8 & WF_HAS_WORD_TRANS) {
          wordTrans = readWordTrans(rd, strings);
        }
        if (sub8 & WF_HAS_KIND_TRANS) {
          kindTransKind = rd.code[rd.p++]! as TokenKind;
          kindTrans = readTrans(rd);
        }
        const nChecks = sub8 >>> 6;
        if (nChecks > 0) {
          checks = new Array<VMWordCheck>(nChecks);
          for (let j = 0; j < nChecks; j++) {
            const chkHdr = rd.code[rd.p++]!;
            const skipT = rd.code[rd.p++]!;
            const guard = masks[rd.code[rd.p++]!]!;
            const cPatOff = rd.code[rd.p++]! | (rd.code[rd.p++]! << 8);
            checks[j] = {
              when: chkHdr & 3,
              kind: ((chkHdr >>> 2) & 0x1f) as TokenKind,
              consume: (chkHdr & 0x80) !== 0,
              skipTable: skipT === 0xff ? -1 : skipT,
              guard,
              patOff: cPatOff,
            };
          }
        }
        break;
      }
      case OP_NUMBER:
        sub8 = rd.code[rd.p++]!;
        if (sub8 & NF_HAS_SUFFIX) {
          nextMask = masks[rd.code[rd.p++]!]!;
          patOff = rd.code[rd.p++]! | (rd.code[rd.p++]! << 8);
        }
        break;
      case OP_QUOTED:
        quoteByte = rd.code[rd.p++]!;
        emit = rd.code[rd.p++]! as TokenKind;
        sub8 = rd.code[rd.p++]!;
        if (sub8 & QF_HAS_PREFIX) {
          const sIdx = rd.code[rd.p++]!;
          open = (sub8 & QF_PREFIX_FOLD ? stringsLower[sIdx] : strings[sIdx])!;
        }
        break;
      case OP_COMMENT:
        sub8 = rd.code[rd.p++]!;
        if (sub8 & CF_HAS_TABLE) tableIdx = rd.code[rd.p++]!;
        if (sub8 & CF_BLOCK) {
          open = strings[rd.code[rd.p++]!]!;
          closeStr = strings[rd.code[rd.p++]!]!;
        } else {
          const cnt = rd.code[rd.p++]!;
          lits = new Array<string>(cnt);
          for (let j = 0; j < cnt; j++) lits[j] = strings[rd.code[rd.p++]!]!;
        }
        break;
      case OP_PAT:
        patOff = rd.code[rd.p++]! | (rd.code[rd.p++]! << 8);
        break;
    }

    rules.push({
      op,
      hdr,
      prevMask,
      trans,
      emit,
      sub8,
      lits,
      litsLower,
      nextMask,
      contMask,
      tableIdx,
      wordTransFold,
      fallbackKind,
      wordTrans,
      kindTransKind,
      kindTrans,
      checks,
      quoteByte,
      open,
      closeStr,
      patOff,
    });
  }

  const modes: CompiledMode[] = [];
  for (let mi = 0; mi < numModes; mi++) {
    const mflags = rd.code[rd.p++]!;
    const defaultKind: TokenKind =
      mflags & MF_HAS_DEFAULT_KIND
        ? (rd.code[rd.p++]! as TokenKind)
        : TokenKind.Plain;
    const newlineTr = mflags & MF_HAS_NEWLINE_TRANS ? readTrans(rd) : STAY_TRANS;
    const defaultTr = mflags & MF_HAS_DEFAULT_TRANS ? readTrans(rd) : STAY_TRANS;

    let fastIdent: FastIdentInfo = DISABLED_FAST_IDENT;
    if (mflags & MF_HAS_FAST_IDENT) {
      const r = rules[rd.code[rd.p++]!]!;
      let wtFirstMask: Uint8Array = EMPTY_MASK;
      let nonTableWtMask: Uint8Array = EMPTY_MASK;
      const nonTableWordTrans: VMWordTrans[] = [];
      if (r.wordTrans.length > 0) {
        wtFirstMask = new Uint8Array(256);
        for (const wt of r.wordTrans) {
          const wlen = wt.word.length;
          if (wlen === 0) continue;
          const tag = wtTag(
            wt.word.charCodeAt(0) & 0xff,
            wt.word.charCodeAt(wlen - 1) & 0xff,
            wlen,
            r.wordTransFold,
          );
          wtFirstMask[tag] = 1;
          if (r.tableIdx < 0 || tables[r.tableIdx]!.lookup(wt.word) === TokenKind.Plain) {
            if (nonTableWtMask === EMPTY_MASK) nonTableWtMask = new Uint8Array(256);
            nonTableWtMask[tag] = 1;
            nonTableWordTrans.push(wt);
          }
        }
      }
      const simple =
        r.checks.length === 0 &&
        r.fallbackKind === TokenKind.Plain &&
        r.trans.op === TR_STAY &&
        r.kindTrans.op === TR_STAY &&
        nonTableWordTrans.length === 0;
      fastIdent = {
        cont: r.contMask,
        tableIdx: r.tableIdx,
        simple,
        callParen: (r.sub8 & WF_CALL_PAREN) !== 0,
        checks: r.checks,
        fallbackKind: r.fallbackKind,
        wtFirstMask,
        wordTransFold: r.wordTransFold,
        wordTrans: r.wordTrans,
        nonTableWtMask,
        nonTableWordTrans,
        kindTransKind: r.kindTransKind,
        kindTrans: r.kindTrans,
        trans: r.trans,
      };
    }

    let identGuardMask: Uint8Array = EMPTY_MASK;
    const guardChain = new Uint8Array(256);
    if (mflags & MF_HAS_IDENT_GUARD) {
      identGuardMask = masks[rd.code[rd.p++]!]!;
      const cnt = rd.code[rd.p++]!;
      for (let j = 0; j < cnt; j++) {
        const b = rd.code[rd.p++]!;
        guardChain[b] = rd.code[rd.p++]!;
      }
    }

    const litGuards: FastLitGuard[] = [];
    if (mflags & MF_HAS_LIT_GUARD) {
      const cnt = rd.code[rd.p++]!;
      for (let j = 0; j < cnt; j++) {
        const b = rd.code[rd.p++]!;
        const mask = masks[rd.code[rd.p++]!]!;
        const chainIdx = rd.code[rd.p++]!;
        const emit = rd.code[rd.p++]! as TokenKind;
        const trans = readTrans(rd);
        guardChain[b] = j;
        litGuards.push({ mask, chainIdx, emit, trans });
      }
    }

    const fastQuoted: [FastQuotedInfo, FastQuotedInfo] = [
      DISABLED_FAST_QUOTED,
      DISABLED_FAST_QUOTED,
    ];
    if (mflags & MF_HAS_FAST_QUOTED) {
      const cnt = rd.code[rd.p++]!;
      for (let j = 0; j < cnt; j++) {
        const rIdx = rd.code[rd.p++]!;
        const r = rules[rIdx]!;
        const escMode = r.sub8 & QF_ESC_MASK;
        const multiline = (r.sub8 & QF_MULTILINE) !== 0;
        const stop = new Uint8Array(256);
        stop[r.quoteByte] = 1;
        if (escMode === QESC_BACKSLASH_SKIP || escMode === QESC_BACKSLASH) {
          stop[92] = 1;
        }
        if (!multiline) stop[10] = 1;
        fastQuoted[j] = {
          stop,
          quoteByte: r.quoteByte,
          emit: r.emit,
          escMode,
          multiline,
          trans: r.trans,
        };
      }
    }

    let numTrans = STAY_TRANS;
    let numHasSuffix = false;
    let numSuffixPat = 0;
    let numSuffixGuard: Uint8Array = EMPTY_MASK;
    if (mflags & MF_HAS_FAST_NUM) {
      const nflags = rd.code[rd.p++]!;
      if (nflags & 1) numTrans = readTrans(rd);
      if (nflags & 2) {
        numHasSuffix = true;
        numSuffixGuard = masks[rd.code[rd.p++]!]!;
        numSuffixPat = rd.code[rd.p++]! | (rd.code[rd.p++]! << 8);
      }
    }

    const slCount = rd.code[rd.p++]!;
    const fastSingle: FastSingleLit[] = new Array<FastSingleLit>(slCount);
    for (let j = 0; j < slCount; j++) {
      const emit = rd.code[rd.p++]! as TokenKind;
      fastSingle[j] = { emit, trans: readTrans(rd) };
    }

    const chainCount = rd.code[rd.p++]!;
    const chains: Uint8Array[] = new Array<Uint8Array>(chainCount);
    for (let j = 0; j < chainCount; j++) {
      const clen = rd.code[rd.p++]!;
      const arr = new Uint8Array(clen);
      for (let k = 0; k < clen; k++) arr[k] = rd.code[rd.p++]!;
      chains[j] = arr;
    }

    const action = new Uint8Array(256);
    for (let b = 0; b < 256; ) {
      const cnt = rd.code[rd.p++]!;
      let val = rd.code[rd.p++]!;
      if (val === ACT_IDENT_FAST && fastIdent.simple) val = ACT_IDENT_SIMPLE;
      action.fill(val, b, b + cnt);
      b += cnt;
    }

    modes.push({
      action,
      guardChain,
      identGuardMask,
      litGuards,
      chains,
      defaultKind,
      newlineTr,
      defaultTr,
      numTrans,
      numHasSuffix,
      numSuffixPat,
      numSuffixGuard,
      fastIdent,
      fastQuoted,
      fastSingle,
    });
  }

  return {
    tables,
    strings,
    stringsLower,
    masks,
    patCode,
    rules,
    modes,
    embeds: spec.embeds ?? [],
    startMode: spec.startMode ?? 0,
  };
}

/** Decodes a precompiled VMSpec into a reusable Grammar. */
export function buildVMGrammar(spec: VMSpec): Grammar {
  const cm = compileVM(spec);
  return new Grammar(
    spec.name,
    (src, e) => scanVM(src, cm, e),
    ...(spec.aliases ?? []),
  );
}
