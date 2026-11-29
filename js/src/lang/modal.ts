import {
  Cursor,
  emitCommentWithTodo,
  hasCallParen,
  isDigit,
  isHexDigit,
  scanNumber,
} from "../cursor.js";
import { type Emitter, Grammar } from "../engine.js";
import { TokenKind } from "../token.js";
import { type WordGroup, WordTable } from "../wordtable.js";
import { onceGrammar } from "./code.js";
import {
  isASCIIAlpha,
  isASCIIAlnum,
  isHexOrNumByte,
  isHyphenIdentCont,
  looksLikeNumber,
  nextCodePointEnd,
  scanStringKind,
} from "./shared.js";

export const enum TransOp {
  Stay = 0,
  Set = 1,
  Push = 2,
  Pop = 3,
  Reset = 4,
  ResetIfEmpty = 5,
  PopReconsume = 6,
}

export interface ModalTrans {
  readonly op: TransOp;
  readonly mode: number;
  readonly retMode?: number;
}

export const TR_STAY: ModalTrans = {
  op: TransOp.Stay,
  mode: 0,
  retMode: 0xff,
};

export interface WordTrans {
  readonly word: string;
  readonly trans: ModalTrans;
}

export const enum RuleKind {
  Lit = 0,
  CommentEol = 1,
  CommentBlock = 2,
  Quoted = 3,
  Balanced = 4,
  Prefixed = 5,
  Word = 6,
  Number = 7,
  SpanToEol = 8,
}

export const enum NumStyle {
  Standard = 0,
  SimpleFloat = 1,
  TomlNum = 2,
  JsonNum = 3,
  CssNum = 4,
  AsmDollarNum = 5,
}

export const enum CC {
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

export const enum RF {
  AtLineStart = 1 << 0,
  LineStartOrSpace = 1 << 1,
  RequireSpaceOrEOF = 1 << 2,
  CaseInsensitive = 1 << 3,
  EmitTodo = 1 << 4,
  Nested = 1 << 5,
  Multiline = 1 << 6,
  Raw = 1 << 7,
  Escapes = 1 << 8,
  DoubledQuote = 1 << 9,
  Triple = 1 << 10,
  ToEol = 1 << 11,
  ReqNonEmptyUnclose = 1 << 12,
  LookaheadColonProp = 1 << 13,
  HexColorCheck = 1 << 14,
  RequireDelim = 1 << 15,
  RequireTableHit = 1 << 16,
  TrimRight = 1 << 17,
  CallParenNoSpace = 1 << 18,
  CallParenSpaces = 1 << 19,
  RepeatPrefix = 1 << 20,
  RequireSpaceAfter = 1 << 21,
  NextRune = 1 << 22,
  BatPercent = 1 << 23,
  Bareword = 1 << 24,
  Signed = 1 << 25,
  StrictNum = 1 << 26,
}

let byteCCTable: Uint8Array | null = null;

function ensureByteCC(): Uint8Array {
  if (byteCCTable) return byteCCTable;
  const t = new Uint8Array(256);
  for (let b = 0; b < 256; b++) {
    let c = 0;
    if ((b >= 97 && b <= 122) || (b >= 65 && b <= 90)) c |= CC.Alpha;
    else if (b >= 48 && b <= 57) c |= CC.Digit;
    else if (b === 95) c |= CC.Under;
    else if (b >= 0x80) c |= CC.NonASCII;
    else if (b === 45) c |= CC.Hyphen;
    else if (b === 46) c |= CC.Dot;
    else if (b === 58) c |= CC.Colon;
    if (b !== 32 && b !== 9 && b !== 13 && b !== 10) c |= CC.NonSpace;
    t[b] = c;
  }
  byteCCTable = t;
  return t;
}

function byteCC(c: number): number {
  return c < 256 ? byteCCTable![c]! : CC.NonASCII | CC.NonSpace;
}

export interface WordTableSpec {
  readonly foldCase?: boolean;
  readonly groups: readonly WordGroup[];
}

export interface ModalRuleSpec {
  readonly kind: RuleKind;
  readonly lits?: readonly string[];
  readonly open?: string;
  readonly close?: string;
  readonly delimBytes?: string;
  readonly boundaryBytes?: string;
  readonly stopBytes?: string;
  readonly units?: readonly string[];
  readonly emit?: TokenKind;
  readonly fallbackKind?: TokenKind;
  readonly lookaheadColonKind?: TokenKind;
  readonly suffixColonKind?: TokenKind;
  readonly trans?: ModalTrans;
  readonly suffixColonTrans?: ModalTrans;
  readonly wordTrans?: readonly WordTrans[];
  readonly tableIdx?: number;
  readonly numStyle?: NumStyle;
  readonly quoteByte?: number;
  readonly closeByte?: number;
  readonly startCC?: number;
  readonly contCC?: number;
  readonly prevNot?: number;
  readonly flags?: number;
}

export interface ModalModeSpec {
  readonly defaultKind?: TokenKind;
  readonly skipSpaces?: boolean;
  readonly newlineTrans?: ModalTrans;
  readonly defaultTrans?: ModalTrans;
  readonly rules: readonly number[];
}

export interface ModalConfig {
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly tables?: readonly WordTableSpec[];
  readonly rules: readonly ModalRuleSpec[];
  readonly modes: readonly ModalModeSpec[];
}

interface CompiledRule {
  readonly spec: ModalRuleSpec;
  readonly litsLower: readonly string[] | null;
  readonly boundaryMask: Uint8Array | null;
  readonly delimMask: Uint8Array | null;
  readonly stopMask: Uint8Array | null;
  readonly unitSinglePct: boolean;
}

interface CompiledMode {
  readonly spec: ModalModeSpec;
  readonly dispatch: Uint32Array;
  readonly ruleIdx: Uint8Array;
}

interface CompiledModal {
  readonly tables: readonly WordTable[];
  readonly rules: readonly CompiledRule[];
  readonly modes: readonly CompiledMode[];
}

function makeByteMask(s: string | undefined): Uint8Array | null {
  if (!s) return null;
  const m = new Uint8Array(256);
  for (let i = 0; i < s.length; i++) {
    m[s.charCodeAt(i) & 0xff] = 1;
  }
  return m;
}

function setLitLead(dispatch: Uint32Array, bit: number, first: number, fold: boolean): void {
  if (fold && ((first >= 97 && first <= 122) || (first >= 65 && first <= 90))) {
    dispatch[first | 32]! |= bit;
    dispatch[first & ~32]! |= bit;
    return;
  }
  dispatch[first]! |= bit;
}

function compileModal(cfg: ModalConfig): CompiledModal {
  const ccTable = ensureByteCC();
  const tables = (cfg.tables ?? []).map((ts) => new WordTable(!!ts.foldCase, ...ts.groups));
  const rules: CompiledRule[] = cfg.rules.map((rs) => {
    const flags = rs.flags ?? 0;
    const litsLower =
      (flags & RF.CaseInsensitive) !== 0 && rs.lits
        ? rs.lits.map((s) => s.toLowerCase())
        : null;
    return {
      spec: rs,
      litsLower,
      boundaryMask: makeByteMask(rs.boundaryBytes),
      delimMask: makeByteMask(rs.delimBytes),
      stopMask: makeByteMask(rs.stopBytes),
      unitSinglePct: rs.units?.length === 1 && rs.units[0] === "%",
    };
  });

  const modes: CompiledMode[] = cfg.modes.map((ms) => {
    const dispatch = new Uint32Array(256);
    const ruleIdx = new Uint8Array(ms.rules);
    for (let ri = 0; ri < ms.rules.length; ri++) {
      const cr = rules[ms.rules[ri]!]!;
      const rs = cr.spec;
      const flags = rs.flags ?? 0;
      const bit = (1 << ri) >>> 0;

      switch (rs.kind) {
        case RuleKind.Lit:
        case RuleKind.CommentEol:
          if (rs.lits) {
            const fold = (flags & RF.CaseInsensitive) !== 0;
            for (const lit of rs.lits) {
              if (lit.length > 0) {
                setLitLead(dispatch, bit, lit.charCodeAt(0) & 0xff, fold);
              }
            }
          }
          break;
        case RuleKind.CommentBlock:
        case RuleKind.Balanced:
        case RuleKind.SpanToEol:
          if (rs.open && rs.open.length > 0) {
            dispatch[rs.open.charCodeAt(0) & 0xff]! |= bit;
          }
          break;
        case RuleKind.Quoted:
        case RuleKind.Prefixed:
          if (rs.quoteByte !== undefined) {
            dispatch[rs.quoteByte]! |= bit;
          }
          break;
        case RuleKind.Word: {
          if ((flags & (RF.Bareword | RF.ToEol)) !== 0) {
            for (let b = 0; b < 256; b++) {
              if (!cr.stopMask || cr.stopMask[b] === 0) dispatch[b]! |= bit;
            }
          } else {
            const startCC = rs.startCC ?? 0;
            for (let b = 0; b < 256; b++) {
              if ((ccTable[b]! & startCC) !== 0) dispatch[b]! |= bit;
            }
          }
          break;
        }
        case RuleKind.Number:
          for (let b = 48; b <= 57; b++) dispatch[b]! |= bit;
          switch (rs.numStyle ?? NumStyle.Standard) {
            case NumStyle.TomlNum:
              if ((flags & RF.Signed) !== 0) {
                dispatch[43]! |= bit;
                dispatch[45]! |= bit;
              }
              break;
            case NumStyle.JsonNum:
              dispatch[45]! |= bit;
              break;
            case NumStyle.CssNum:
              dispatch[46]! |= bit;
              break;
            case NumStyle.AsmDollarNum:
              dispatch[36]! |= bit;
              break;
          }
          break;
      }
    }
    return { spec: ms, dispatch, ruleIdx };
  });

  return { tables, rules, modes };
}

/** Lazily compiles and caches a Grammar for a modal language config. */
export function buildModalGrammar(cfg: ModalConfig): () => Grammar {
  return /*@__PURE__*/ onceGrammar(() => {
    const cm = compileModal(cfg);
    return new Grammar(
      cfg.name,
      (src, e) => scanModal(src, cm, e),
      ...(cfg.aliases ?? []),
    );
  });
}

function isWordSpace(c: number): boolean {
  return c === 32 || c === 9 || c === 13 || c === 10;
}

function isHexColor(src: string, start: number, end: number): boolean {
  const len = end - start;
  if (len !== 3 && len !== 4 && len !== 6 && len !== 8) return false;
  for (let i = start; i < end; i++) {
    if (!isHexDigit(src.charCodeAt(i))) return false;
  }
  return true;
}

function matchCloseByte(src: string, end: number, closeByte: number): number {
  if (closeByte === 0) return end;
  return end < src.length && src.charCodeAt(end) === closeByte ? end + 1 : 0;
}

function scanPrefixedBody(
  src: string,
  pos: number,
  startCC: number,
  contCC: number,
  closeByte: number,
  flags: number,
): number {
  const n = src.length;
  if ((flags & RF.NextRune) !== 0) {
    return pos + 1 < n ? nextCodePointEnd(src, pos + 1) : 0;
  }
  if ((flags & RF.BatPercent) !== 0) {
    if (pos + 2 < n && src.charCodeAt(pos + 1) === 37 && isASCIIAlpha(src.charCodeAt(pos + 2))) {
      return pos + 3;
    }
    if (pos + 2 < n && src.charCodeAt(pos + 1) === 126 && isASCIIAlnum(src.charCodeAt(pos + 2))) {
      let end = pos + 3;
      while (end < n && isASCIIAlnum(src.charCodeAt(end))) end++;
      return end;
    }
    if (pos + 1 < n && (isDigit(src.charCodeAt(pos + 1)) || src.charCodeAt(pos + 1) === 42)) {
      return pos + 2;
    }
    if (pos + 1 < n && (byteCC(src.charCodeAt(pos + 1)) & CC.IdentStart) !== 0) {
      let end = pos + 2;
      while (end < n && (byteCC(src.charCodeAt(end)) & CC.IdentCont) !== 0) end++;
      if (end < n && src.charCodeAt(end) === 37) return end + 1;
    }
    return 0;
  }
  if (pos + 1 >= n || (byteCC(src.charCodeAt(pos + 1)) & startCC) === 0) return 0;
  let end = pos + 2;
  while (end < n && (byteCC(src.charCodeAt(end)) & contCC) !== 0) end++;
  return matchCloseByte(src, end, closeByte);
}

function matchPrefix(
  src: string,
  pos: number,
  pat: string,
  patLower: string | null,
): boolean {
  if (src.length - pos < pat.length) return false;
  if (patLower === null) return src.startsWith(pat, pos);
  return src.slice(pos, pos + pat.length).toLowerCase() === patLower;
}

function scanTOMLNumber(src: string, pos: number, signed: boolean): number {
  const n = src.length;
  let i = pos;
  if (signed && i < n && (src.charCodeAt(i) === 43 || src.charCodeAt(i) === 45)) {
    if (i + 1 >= n || !isDigit(src.charCodeAt(i + 1))) return 0;
    i++;
  }
  while (i < n) {
    const c = src.charCodeAt(i);
    if (isDigit(c) || c === 46 || c === 95 || c === 101 || c === 69) i++;
    else break;
  }
  while (i < n) {
    const c = src.charCodeAt(i);
    if (
      isHexDigit(c) ||
      c === 46 ||
      c === 95 ||
      c === 45 ||
      c === 58 ||
      c === 84 ||
      c === 90 ||
      c === 43 ||
      c === 120 ||
      c === 111
    ) {
      i++;
    } else break;
  }
  return i;
}

function scanTexDigits(src: string, pos: number): number {
  const n = src.length;
  let i = pos;
  while (i < n && isDigit(src.charCodeAt(i))) i++;
  if (i + 1 < n && src.charCodeAt(i) === 46 && isDigit(src.charCodeAt(i + 1))) {
    i++;
    while (i < n && isDigit(src.charCodeAt(i))) i++;
  }
  return i;
}

function lookupWordTrans(
  w: string,
  list: readonly WordTrans[] | undefined,
): ModalTrans | null {
  if (!list) return null;
  for (const wt of list) {
    if (wt.word === w) return wt.trans;
  }
  return null;
}

function execRule(
  src: string,
  pos: number,
  lineStart: boolean,
  cr: CompiledRule,
  tables: readonly WordTable[],
  e: Emitter,
): [number, ModalTrans] | null {
  const rs = cr.spec;
  const n = src.length;
  const flags = rs.flags ?? 0;

  if ((flags & RF.AtLineStart) !== 0 && !lineStart) return null;
  if ((flags & RF.LineStartOrSpace) !== 0 && !lineStart && !isWordSpace(src.charCodeAt(pos - 1))) {
    return null;
  }
  if (rs.prevNot && pos > 0 && (byteCC(src.charCodeAt(pos - 1)) & rs.prevNot) !== 0) {
    return null;
  }
  if (cr.boundaryMask && pos > 0 && !cr.boundaryMask[src.charCodeAt(pos - 1)]) {
    return null;
  }

  const trDefault = rs.trans ?? TR_STAY;
  const emit = rs.emit ?? TokenKind.Plain;

  switch (rs.kind) {
    case RuleKind.Lit: {
      const lits = rs.lits!;
      for (let i = 0; i < lits.length; i++) {
        const pat = lits[i]!;
        if (matchPrefix(src, pos, pat, cr.litsLower ? cr.litsLower[i]! : null)) {
          const end = pos + pat.length;
          if ((flags & RF.RequireSpaceAfter) !== 0 && end < n && !isWordSpace(src.charCodeAt(end))) {
            continue;
          }
          if (emit !== TokenKind.Plain) e.emit(pos, end, emit);
          return [end, trDefault];
        }
      }
      return null;
    }

    case RuleKind.CommentEol: {
      const lits = rs.lits!;
      const reqSpace = (flags & RF.RequireSpaceOrEOF) !== 0;
      for (let i = 0; i < lits.length; i++) {
        const pat = lits[i]!;
        if (matchPrefix(src, pos, pat, cr.litsLower ? cr.litsLower[i]! : null)) {
          const after = pos + pat.length;
          if (reqSpace && after < n && !isWordSpace(src.charCodeAt(after))) {
            continue;
          }
          const nl = src.indexOf("\n", after);
          const end = nl >= 0 ? nl : n;
          if ((flags & RF.EmitTodo) !== 0) {
            emitCommentWithTodo(src, pos, end, e);
          } else {
            e.emit(pos, end, TokenKind.Comment);
          }
          return [end, trDefault];
        }
      }
      return null;
    }

    case RuleKind.CommentBlock: {
      const open = rs.open!;
      if (!src.startsWith(open, pos)) return null;
      const cur = new Cursor(src, pos + open.length);
      if ((flags & RF.Nested) !== 0) cur.scanNestedComment(open, rs.close!);
      else cur.scanUntil(rs.close!);
      if ((flags & RF.EmitTodo) !== 0) {
        emitCommentWithTodo(src, pos, cur.pos, e);
      } else {
        e.emit(pos, cur.pos, TokenKind.Comment);
      }
      return [cur.pos, trDefault];
    }

    case RuleKind.Quoted: {
      const q = rs.quoteByte!;
      if ((flags & RF.ToEol) !== 0) {
        const nl = src.indexOf("\n", pos + 1);
        let end = nl >= 0 ? nl : n;
        if ((flags & RF.ReqNonEmptyUnclose) !== 0) {
          const closeIdx = src.indexOf(String.fromCharCode(q), pos + 1);
          if (closeIdx >= 0 && closeIdx < end) {
            end = closeIdx + 1;
          } else if (pos + 1 >= end) {
            return null;
          }
        }
        e.emit(pos, end, emit);
        return [end, trDefault];
      }
      const multiline = (flags & RF.Multiline) !== 0;
      const raw = (flags & RF.Raw) !== 0;
      if ((flags & RF.Triple) !== 0) {
        if (pos + 2 >= n || src.charCodeAt(pos + 1) !== q || src.charCodeAt(pos + 2) !== q) {
          return null;
        }
        const closeSeq = src.slice(pos, pos + 3);
        const end = scanStringKind(src, pos, pos + 3, closeSeq, true, true, false, false, emit, e);
        return [end, trDefault];
      }
      if ((flags & (RF.Escapes | RF.DoubledQuote | RF.LookaheadColonProp)) === 0) {
        const cur = new Cursor(src, pos);
        cur.scanQuoted(q, multiline, raw);
        if (emit !== TokenKind.Plain) e.emit(pos, cur.pos, emit);
        return [cur.pos, trDefault];
      }
      let kind = emit;
      if ((flags & RF.LookaheadColonProp) !== 0) {
        const cur = new Cursor(src, pos);
        cur.scanQuoted(q, multiline, raw);
        let k = cur.pos;
        while (k < n && (src.charCodeAt(k) === 32 || src.charCodeAt(k) === 9)) k++;
        if (k < n && src.charCodeAt(k) === 58) kind = TokenKind.Property;
      }
      const end = scanStringKind(
        src,
        pos,
        pos + 1,
        src[pos]!,
        multiline,
        raw,
        (flags & RF.Escapes) !== 0,
        (flags & RF.DoubledQuote) !== 0,
        kind,
        e,
      );
      return [end, trDefault];
    }

    case RuleKind.Balanced: {
      const open = rs.open!;
      if (!src.startsWith(open, pos)) return null;
      const cur = new Cursor(src, pos + open.length);
      cur.scanBalanced(open.charCodeAt(open.length - 1), rs.closeByte!, false);
      if (emit !== TokenKind.Plain) e.emit(pos, cur.pos, emit);
      return [cur.pos, trDefault];
    }

    case RuleKind.Prefixed: {
      const end = scanPrefixedBody(
        src,
        pos,
        rs.startCC ?? 0,
        rs.contCC ?? 0,
        rs.closeByte ?? 0,
        flags,
      );
      if (end === 0) return null;
      const suffixColonKind = rs.suffixColonKind ?? TokenKind.Plain;
      if (suffixColonKind !== TokenKind.Plain && end < n && src.charCodeAt(end) === 58) {
        e.emit(pos, end + 1, suffixColonKind);
        return [end + 1, rs.suffixColonTrans ?? TR_STAY];
      }
      const body = src.slice(pos + 1, end);
      let tr = trDefault;
      let kind = emit;
      if (rs.tableIdx !== undefined && rs.tableIdx >= 0) {
        const k = tables[rs.tableIdx]!.lookup(body);
        if (k !== TokenKind.Plain) {
          kind = k;
          const wt = lookupWordTrans(body, rs.wordTrans);
          if (wt) tr = wt;
        }
      } else if ((flags & RF.HexColorCheck) !== 0 && isHexColor(src, pos + 1, end)) {
        kind = TokenKind.Number;
      }
      if (kind !== TokenKind.Plain) e.emit(pos, end, kind);
      return [end, tr];
    }

    case RuleKind.Word: {
      let end = pos;
      let valEnd: number;
      if ((flags & RF.Bareword) !== 0) {
        const stop = cr.stopMask;
        while (end < n && (!stop || !stop[src.charCodeAt(end)])) end++;
        if (end === pos) return null;
        valEnd = end;
      } else if ((flags & RF.ToEol) !== 0) {
        const reqDelim = (flags & RF.RequireDelim) !== 0;
        let foundDelim = false;
        while (end < n && src.charCodeAt(end) !== 10) {
          if (reqDelim && cr.delimMask && cr.delimMask[src.charCodeAt(end)]) {
            foundDelim = true;
            break;
          }
          end++;
        }
        if (reqDelim && (!foundDelim || end === pos)) return null;
        valEnd = end;
        if ((flags & RF.TrimRight) !== 0) {
          while (valEnd > pos) {
            const b = src.charCodeAt(valEnd - 1);
            if (b === 32 || b === 9 || b === 13) valEnd--;
            else break;
          }
          if (valEnd === pos) return null;
        }
      } else {
        const contCC = rs.contCC ?? 0;
        end++;
        while (end < n && (byteCC(src.charCodeAt(end)) & contCC) !== 0) end++;
        valEnd = end;
      }

      const suffixColonKind = rs.suffixColonKind ?? TokenKind.Plain;
      if (suffixColonKind !== TokenKind.Plain && end < n && src.charCodeAt(end) === 58) {
        e.emit(pos, end + 1, suffixColonKind);
        return [end + 1, rs.suffixColonTrans ?? TR_STAY];
      }
      const lookaheadColonKind = rs.lookaheadColonKind ?? TokenKind.Plain;
      if (lookaheadColonKind !== TokenKind.Plain) {
        let k = end;
        while (k < n && (src.charCodeAt(k) === 32 || src.charCodeAt(k) === 9)) k++;
        if (k < n && src.charCodeAt(k) === 58 && (k + 1 >= n || src.charCodeAt(k + 1) !== 58)) {
          e.emit(pos, valEnd, lookaheadColonKind);
          return [end, trDefault];
        }
      }

      const w = src.slice(pos, valEnd);
      let tr = trDefault;
      if (rs.tableIdx !== undefined && rs.tableIdx >= 0) {
        const k = tables[rs.tableIdx]!.lookup(w);
        if (k !== TokenKind.Plain) {
          let matched = true;
          if (cr.delimMask) {
            let p = end;
            while (p < n && (src.charCodeAt(p) === 32 || src.charCodeAt(p) === 9)) p++;
            matched = p === n || !!cr.delimMask[src.charCodeAt(p)];
          }
          if (matched) {
            e.emit(pos, valEnd, k);
            const wt = lookupWordTrans(w, rs.wordTrans);
            if (wt) tr = wt;
            return [end, tr];
          }
        }
        if ((flags & RF.RequireTableHit) !== 0) return null;
      }

      if ((flags & RF.CallParenNoSpace) !== 0 && end < n && src.charCodeAt(end) === 40) {
        e.emit(pos, valEnd, TokenKind.Func);
        return [end, tr];
      }
      if ((flags & RF.CallParenSpaces) !== 0 && hasCallParen(src, end)) {
        e.emit(pos, valEnd, TokenKind.Func);
        return [end, tr];
      }

      const fallbackKind = rs.fallbackKind ?? TokenKind.Plain;
      if ((flags & RF.StrictNum) !== 0) {
        if (looksLikeNumber(w)) {
          e.emit(pos, valEnd, TokenKind.Number);
        } else if (fallbackKind !== TokenKind.Plain) {
          e.emit(pos, end, fallbackKind);
        }
      } else if (fallbackKind !== TokenKind.Plain) {
        e.emit(pos, valEnd, fallbackKind);
      }
      return [end, tr];
    }

    case RuleKind.Number: {
      let end = pos;
      switch (rs.numStyle ?? NumStyle.Standard) {
        case NumStyle.Standard:
          end = scanNumber(src, pos);
          if (rs.units && rs.units.length > 0) {
            if (cr.unitSinglePct && end < n && src.charCodeAt(end) === 37) {
              end++;
            } else {
              for (const u of rs.units) {
                if (
                  src.startsWith(u, end) &&
                  (end + u.length >= n || !isHyphenIdentCont(src.charCodeAt(end + u.length)))
                ) {
                  end += u.length;
                  break;
                }
              }
            }
          }
          break;
        case NumStyle.SimpleFloat:
          end = scanTexDigits(src, pos);
          break;
        case NumStyle.TomlNum:
          end = scanTOMLNumber(src, pos, (flags & RF.Signed) !== 0);
          if (end === 0) return null;
          break;
        case NumStyle.JsonNum: {
          if (src.charCodeAt(end) === 45) end++;
          while (end < n && isHexOrNumByte(src.charCodeAt(end))) end++;
          const kind =
            end > pos + 1 || isDigit(src.charCodeAt(pos)) ? TokenKind.Number : TokenKind.Operator;
          e.emit(pos, end, kind);
          return [end, trDefault];
        }
        case NumStyle.CssNum:
          if (src.charCodeAt(end) === 46) {
            if (end + 1 >= n || !isDigit(src.charCodeAt(end + 1))) return null;
            end++;
          }
          while (end < n && (isDigit(src.charCodeAt(end)) || src.charCodeAt(end) === 46)) end++;
          while (end < n) {
            const c = src.charCodeAt(end);
            if ((c >= 97 && c <= 122) || c === 37) end++;
            else break;
          }
          break;
        case NumStyle.AsmDollarNum:
          if (pos + 1 < n && isDigit(src.charCodeAt(pos + 1))) {
            end = scanNumber(src, pos + 1);
          } else if (pos + 1 < n && isHexDigit(src.charCodeAt(pos + 1))) {
            end = pos + 2;
            while (end < n && isHexDigit(src.charCodeAt(end))) end++;
          } else {
            return null;
          }
          break;
      }
      e.emit(pos, end, TokenKind.Number);
      return [end, trDefault];
    }

    case RuleKind.SpanToEol: {
      const open = rs.open!;
      if (!src.startsWith(open, pos)) return null;
      let j = pos + open.length;
      if ((flags & RF.RepeatPrefix) !== 0 && open.length === 1) {
        const b = open.charCodeAt(0);
        while (j < n && src.charCodeAt(j) === b) j++;
      }
      if (
        (flags & RF.RequireSpaceAfter) !== 0 &&
        (j >= n || (src.charCodeAt(j) !== 32 && src.charCodeAt(j) !== 9))
      ) {
        return null;
      }
      let end = j;
      const stop = cr.stopMask;
      while (end < n && src.charCodeAt(end) !== 10 && (!stop || !stop[src.charCodeAt(end)])) {
        end++;
      }
      if ((flags & RF.TrimRight) !== 0) {
        while (end > pos && (src.charCodeAt(end - 1) === 32 || src.charCodeAt(end - 1) === 9)) {
          end--;
        }
      }
      e.emit(pos, end, emit);
      return [end, trDefault];
    }
  }
}

function applyTrans(mode: number, sp: { v: number }, stack: Uint8Array, tr: ModalTrans): number {
  switch (tr.op) {
    case TransOp.Set:
      return tr.mode;
    case TransOp.Push:
      if (sp.v < stack.length) {
        stack[sp.v++] = tr.retMode === undefined || tr.retMode === 0xff ? mode : tr.retMode;
      }
      return tr.mode;
    case TransOp.Pop:
      return sp.v > 0 ? stack[--sp.v]! : tr.mode;
    case TransOp.Reset:
      sp.v = 0;
      return tr.mode;
    case TransOp.ResetIfEmpty:
      return sp.v === 0 ? tr.mode : mode;
    default:
      return mode;
  }
}

function scanModal(src: string, cm: CompiledModal, e: Emitter): void {
  const n = src.length;
  if (n === 0) return;
  const stack = new Uint8Array(32);
  const sp = { v: 0 };
  let mode = 0;
  let i = 0;
  let lineStart = true;

  while (i < n && !e.stopped()) {
    const ch = src.charCodeAt(i);
    const m = cm.modes[mode]!;
    let mask = ch < 256 ? m.dispatch[ch]! : 0;
    let matched = false;
    while (mask !== 0) {
      const lsb = mask & -mask;
      mask ^= lsb;
      const rIdx = 31 - Math.clz32(lsb);
      const res = execRule(src, i, lineStart, cm.rules[m.ruleIdx[rIdx]!]!, cm.tables, e);
      if (res) {
        const next = res[0];
        lineStart = next > i && src.charCodeAt(next - 1) === 10;
        mode = applyTrans(mode, sp, stack, res[1]);
        i = next;
        matched = true;
        break;
      }
    }
    if (matched) continue;
    if (m.spec.defaultTrans?.op === TransOp.PopReconsume && sp.v > 0) {
      mode = stack[--sp.v]!;
      continue;
    }
    if (ch === 10) {
      i++;
      lineStart = true;
      if (m.spec.newlineTrans) mode = applyTrans(mode, sp, stack, m.spec.newlineTrans);
      continue;
    }
    if (m.spec.skipSpaces && (ch === 32 || ch === 9 || ch === 13)) {
      i++;
      continue;
    }
    const defKind = m.spec.defaultKind ?? TokenKind.Plain;
    if (defKind !== TokenKind.Plain) e.emit(i, i + 1, defKind);
    i++;
    lineStart = false;
  }
}
