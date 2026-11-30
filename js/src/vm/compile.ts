import { Grammar } from "../engine.js";
import { TokenKind } from "../token.js";
import { WordTable } from "../wordtable.js";
import {
  ACT_IDENT_FAST,
  ACT_IDENT_SIMPLE,
  CF_BLOCK,
  type CompiledMode,
  type CompiledVM,
  DISABLED_FAST_IDENT,
  DISABLED_FAST_QUOTED,
  EMPTY_MASK,
  ensureByteCC,
  type FastIdentInfo,
  type FastLitGuard,
  type FastQuotedInfo,
  type FastSingleLit,
  hasMask,
  HDR_BOUNDARY,
  HDR_PREV_NOT,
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
  MF_HAS_NUM_TRANS,
  OP_COMMENT,
  OP_LIT,
  OP_NUMBER,
  OP_PAT,
  OP_QUOTED,
  OP_WORD,
  QF_COLON_KEY,
  QF_ESCAPES,
  QF_HAS_PREFIX,
  QF_MULTILINE,
  QF_RAW,
  STAY_TRANS,
  TR_POP_RECONSUME,
  TR_PUSH,
  TR_PUSH_RET,
  TR_STAY,
  type VMRule,
  type VMSpec,
  type VMTrans,
  type VMWordTrans,
  WF_BANG_MACRO,
  WF_CALL_PAREN,
  WF_HAS_AFTER_PAT,
  WF_HAS_EXTRA_CONT,
  WF_HAS_EXTRA_START,
  WF_HAS_FALLBACK,
  WF_HAS_KWD_CALL_PAT,
  WF_HAS_PRE_PAT,
  WF_HAS_WORD_TRANS,
} from "./format.js";
import { scanVM } from "./scan.js";

interface Reader {
  readonly code: readonly number[];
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

function readWordTrans(
  rd: Reader,
  strs: readonly string[],
): [VMWordTrans[], VMTrans] {
  const cnt = rd.code[rd.p++]!;
  const wt: VMWordTrans[] = [];
  let kwdTrans = STAY_TRANS;
  for (let i = 0; i < cnt; i++) {
    const word = strs[rd.code[rd.p++]!]!;
    const trans = readTrans(rd);
    if (word === "*") {
      kwdTrans = trans;
    } else {
      wt.push({ word, trans });
    }
  }
  return [wt, kwdTrans];
}

function compileVM(spec: VMSpec): CompiledVM {
  const byteCC = ensureByteCC();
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
  const patCode = Uint8Array.from(spec.patCode ?? []);
  const rd: Reader = { code: spec.code, p: 0 };

  const numRules = rd.code[rd.p++]!;
  const numModes = rd.code[rd.p++]!;

  const rules: VMRule[] = [];
  for (let i = 0; i < numRules; i++) {
    const op = rd.code[rd.p++]!;
    const hdr = rd.code[rd.p++]!;
    const prevNot = hdr & HDR_PREV_NOT ? rd.code[rd.p++]! : 0;
    const boundaryMask = hdr & HDR_BOUNDARY ? masks[rd.code[rd.p++]!]! : EMPTY_MASK;
    const trans = hdr & HDR_TRANS ? readTrans(rd) : STAY_TRANS;

    let emit: TokenKind = TokenKind.Plain;
    let sub8 = 0;
    let sub16 = 0;
    let lits: string[] = [];
    let litsLower: string[] = [];
    let nextMask: Uint8Array = EMPTY_MASK;
    let contCC = 0;
    let tableIdx = -1;
    let extraCont: Uint8Array = EMPTY_MASK;
    let fallbackKind: TokenKind = TokenKind.Plain;
    let wordTrans: VMWordTrans[] = [];
    let kwdTrans = STAY_TRANS;
    let quoteByte = 0;
    let open = "";
    let closeStr = "";
    let patOff = 0;
    let preGuard: Uint8Array = EMPTY_MASK;
    let afterGuard: Uint8Array = EMPTY_MASK;
    let afterKind: TokenKind = TokenKind.Plain;
    let kwdCallGuard: Uint8Array = EMPTY_MASK;
    let prePatOff = 0;
    let afterPatOff = 0;
    let kwdCallPatOff = 0;
    let kwdCallSkipTable = -1;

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
        sub16 = rd.code[rd.p++]! | (rd.code[rd.p++]! << 8);
        rd.p++; // startCC (used at compile time)
        contCC = rd.code[rd.p++]!;
        const tIdx = rd.code[rd.p++]!;
        if (tIdx !== 0xff) tableIdx = tIdx;
        if (sub16 & WF_HAS_EXTRA_START) rd.p++;
        if (sub16 & WF_HAS_EXTRA_CONT) extraCont = masks[rd.code[rd.p++]!]!;
        if (sub16 & WF_HAS_FALLBACK) fallbackKind = rd.code[rd.p++]! as TokenKind;
        if (sub16 & WF_HAS_WORD_TRANS) {
          [wordTrans, kwdTrans] = readWordTrans(rd, strings);
        }
        if (sub16 & WF_HAS_PRE_PAT) {
          preGuard = masks[rd.code[rd.p++]!]!;
          prePatOff = rd.code[rd.p++]! | (rd.code[rd.p++]! << 8);
        }
        if (sub16 & WF_HAS_AFTER_PAT) {
          afterKind = rd.code[rd.p++]! as TokenKind;
          afterGuard = masks[rd.code[rd.p++]!]!;
          afterPatOff = rd.code[rd.p++]! | (rd.code[rd.p++]! << 8);
        }
        if (sub16 & WF_HAS_KWD_CALL_PAT) {
          kwdCallSkipTable = rd.code[rd.p++]!;
          kwdCallGuard = masks[rd.code[rd.p++]!]!;
          kwdCallPatOff = rd.code[rd.p++]! | (rd.code[rd.p++]! << 8);
        }
        break;
      }
      case OP_NUMBER:
        sub8 = rd.code[rd.p++]!;
        break;
      case OP_QUOTED:
        quoteByte = rd.code[rd.p++]!;
        emit = rd.code[rd.p++]! as TokenKind;
        sub8 = rd.code[rd.p++]!;
        if (sub8 & QF_HAS_PREFIX) open = strings[rd.code[rd.p++]!]!;
        break;
      case OP_COMMENT:
        sub8 = rd.code[rd.p++]!;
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
      prevNot,
      boundaryMask,
      trans,
      emit,
      sub8,
      sub16,
      lits,
      litsLower,
      nextMask,
      contCC,
      tableIdx,
      extraCont,
      fallbackKind,
      wordTrans,
      kwdTrans,
      quoteByte,
      open,
      closeStr,
      patOff,
      preGuard,
      afterGuard,
      afterKind,
      kwdCallGuard,
      prePatOff,
      afterPatOff,
      kwdCallPatOff,
      kwdCallSkipTable,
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
      const cont = new Uint8Array(256);
      const hasExtra = (r.sub16 & WF_HAS_EXTRA_CONT) !== 0;
      for (let b = 0; b < 256; b++) {
        if ((byteCC[b]! & r.contCC) !== 0 || (hasExtra && hasMask(r.extraCont, b))) {
          cont[b] = 1;
        }
      }
      let wtFirstMask: Uint8Array = EMPTY_MASK;
      let nonTableWtMask: Uint8Array = EMPTY_MASK;
      const nonTableWordTrans: VMWordTrans[] = [];
      if (r.wordTrans.length > 0) {
        wtFirstMask = new Uint8Array(256);
        for (const wt of r.wordTrans) {
          if (wt.word.length === 0) continue;
          const b0 = wt.word.charCodeAt(0) & 0xff;
          wtFirstMask[b0] = 1;
          if (r.tableIdx < 0 || tables[r.tableIdx]!.lookup(wt.word) === TokenKind.Plain) {
            if (nonTableWtMask === EMPTY_MASK) nonTableWtMask = new Uint8Array(256);
            nonTableWtMask[b0] = 1;
            nonTableWordTrans.push(wt);
          }
        }
      }
      const simple =
        (r.sub16 & (WF_HAS_PRE_PAT | WF_HAS_AFTER_PAT | WF_HAS_KWD_CALL_PAT)) === 0 &&
        r.fallbackKind === TokenKind.Plain &&
        r.trans.op === TR_STAY &&
        r.kwdTrans.op === TR_STAY &&
        nonTableWordTrans.length === 0;
      fastIdent = {
        cont,
        tableIdx: r.tableIdx,
        simple,
        bangMacro: (r.sub16 & WF_BANG_MACRO) !== 0,
        callParen: (r.sub16 & WF_CALL_PAREN) !== 0,
        hasPrePat: (r.sub16 & WF_HAS_PRE_PAT) !== 0,
        hasAfterPat: (r.sub16 & WF_HAS_AFTER_PAT) !== 0,
        hasKwdCallPat: (r.sub16 & WF_HAS_KWD_CALL_PAT) !== 0,
        preGuard: r.preGuard,
        afterGuard: r.afterGuard,
        afterKind: r.afterKind,
        kwdCallGuard: r.kwdCallGuard,
        prePatOff: r.prePatOff,
        afterPatOff: r.afterPatOff,
        kwdCallPatOff: r.kwdCallPatOff,
        kwdCallSkipTable: r.kwdCallSkipTable,
        fallbackKind: r.fallbackKind,
        wtFirstMask,
        wordTrans: r.wordTrans,
        nonTableWtMask,
        nonTableWordTrans,
        kwdTrans: r.kwdTrans,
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
        const multiline = (r.sub8 & QF_MULTILINE) !== 0;
        const stop = new Uint8Array(256);
        stop[r.quoteByte] = 1;
        stop[92] = 1;
        if (!multiline) stop[10] = 1;
        fastQuoted[j] = {
          stop,
          quoteByte: r.quoteByte,
          emit: r.emit,
          multiline,
          raw: (r.sub8 & QF_RAW) !== 0,
          escapes: (r.sub8 & QF_ESCAPES) !== 0,
          colonKey: (r.sub8 & QF_COLON_KEY) !== 0,
          trans: r.trans,
        };
      }
    }

    const numTrans = mflags & MF_HAS_NUM_TRANS ? readTrans(rd) : STAY_TRANS;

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
      fastIdent,
      fastQuoted,
      fastSingle,
    });
  }

  return {
    byteCC,
    tables,
    strings,
    stringsLower,
    masks,
    patCode,
    rules,
    modes,
    embeds: spec.embeds ?? [],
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
