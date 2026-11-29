import {
  Cursor,
  emitCommentWithTodo,
  hasCallParen,
  isDigit,
  isHexDigit,
  isIdentCont,
  isIdentStart,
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

export const enum BodyClass {
  Ident = 0,
  HyphenIdent = 1,
  CssDotIdent = 2,
  AsciiAlpha = 3,
  AsciiAlnum = 4,
  PsVar = 5,
  PsVarIdent = 6,
  DotIdent = 7,
  NonSpace = 8,
  NextRune = 9,
  BatPercent = 10,
}

export const enum WordClass {
  Ident = 0,
  HyphenIdent = 1,
  CssIdent = 2,
  Bareword = 3,
  TomlKey = 4,
  ToEol = 5,
}

export const enum PrevNot {
  None = 0,
  IdentCont = 1,
  HyphenIdentCont = 2,
}

export const enum NumStyle {
  Standard = 0,
  SimpleFloat = 1,
  TomlNum = 2,
  TomlSignedNum = 3,
  JsonNum = 4,
  CssNum = 5,
  AsmDollarNum = 6,
}

export const enum WordFallback {
  None = 0,
  Emit = 1,
  StrictNumber = 2,
  StrictNumberOrString = 3,
}

export interface WordTableSpec {
  readonly foldCase: boolean;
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
  readonly wordClass?: WordClass;
  readonly bodyClass?: BodyClass;
  readonly prevNot?: PrevNot;
  readonly numStyle?: NumStyle;
  readonly fallback?: WordFallback;
  readonly quoteByte?: number;
  readonly closeByte?: number;
  readonly atLineStart?: boolean;
  readonly lineStartOrSpace?: boolean;
  readonly requireSpaceOrEOF?: boolean;
  readonly prevBoundary?: boolean;
  readonly caseInsensitive?: boolean;
  readonly emitTodo?: boolean;
  readonly nested?: boolean;
  readonly multiline?: boolean;
  readonly raw?: boolean;
  readonly escapes?: boolean;
  readonly emitEscapes?: boolean;
  readonly doubledQuote?: boolean;
  readonly triple?: boolean;
  readonly toEol?: boolean;
  readonly reqNonEmptyUnclose?: boolean;
  readonly lookaheadColonProp?: boolean;
  readonly handleQuotes?: boolean;
  readonly hexColorCheck?: boolean;
  readonly requireDelim?: boolean;
  readonly requireTableHit?: boolean;
  readonly trimRight?: boolean;
  readonly suffixColonConsume?: boolean;
  readonly callParenNoSpace?: boolean;
  readonly callParenSpaces?: boolean;
  readonly repeatPrefix?: boolean;
  readonly requireSpaceAfter?: boolean;
}

export interface ModalModeSpec {
  readonly defaultKind?: TokenKind;
  readonly skipSpaces?: boolean;
  readonly newlineTrans?: ModalTrans;
  readonly defaultTrans?: ModalTrans;
  readonly rules: readonly ModalRuleSpec[];
}

export interface ModalConfig {
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly tables: readonly WordTableSpec[];
  readonly modes: readonly ModalModeSpec[];
}

interface CompiledRule {
  readonly spec: ModalRuleSpec;
  readonly litsLower?: readonly string[];
  readonly boundaryMask?: Uint8Array;
  readonly delimMask?: Uint8Array;
  readonly stopMask?: Uint8Array;
  readonly unitSinglePct: boolean;
}

interface CompiledMode {
  readonly spec: ModalModeSpec;
  readonly dispatch: Int32Array;
  readonly rules: readonly CompiledRule[];
}

interface CompiledModal {
  readonly tables: readonly WordTable[];
  readonly modes: readonly CompiledMode[];
}

function makeByteMask(s: string | undefined): Uint8Array | undefined {
  if (!s) return undefined;
  const m = new Uint8Array(256);
  for (let i = 0; i < s.length; i++) {
    m[s.charCodeAt(i)] = 1;
  }
  return m;
}

function setLitLead(
  m: Int32Array,
  bit: number,
  first: number,
  fold: boolean | undefined,
): void {
  if (fold && ((first >= 97 && first <= 122) || (first >= 65 && first <= 90))) {
    m[first | 32]! |= bit;
    m[first & ~32]! |= bit;
  } else {
    m[first]! |= bit;
  }
}

function compileModal(cfg: ModalConfig): CompiledModal {
  const tables = cfg.tables.map((ts) => new WordTable(ts.foldCase, ...ts.groups));
  const modes: CompiledMode[] = cfg.modes.map((ms) => {
    const dispatch = new Int32Array(256);
    const rules: CompiledRule[] = ms.rules.map((rs, ri) => {
      const boundaryMask = makeByteMask(rs.boundaryBytes);
      const delimMask = makeByteMask(rs.delimBytes);
      const stopMask = makeByteMask(rs.stopBytes);
      const unitSinglePct = rs.units?.includes("%") ?? false;
      const litsLower = rs.caseInsensitive
        ? rs.lits?.map((l) => l.toLowerCase())
        : undefined;
      const bit = 1 << ri;

      switch (rs.kind) {
        case RuleKind.Lit:
        case RuleKind.CommentEol:
          if (rs.lits) {
            for (const lit of rs.lits) {
              if (lit.length > 0) {
                setLitLead(dispatch, bit, lit.charCodeAt(0), rs.caseInsensitive);
              }
            }
          }
          if (rs.kind === RuleKind.Lit && (!rs.lits || rs.lits.length === 0)) {
            for (let b = 0; b < 256; b++) dispatch[b]! |= bit;
          }
          break;
        case RuleKind.CommentBlock:
        case RuleKind.Balanced:
        case RuleKind.SpanToEol:
          if (rs.open && rs.open.length > 0) {
            dispatch[rs.open.charCodeAt(0)]! |= bit;
          }
          break;
        case RuleKind.Quoted:
        case RuleKind.Prefixed:
          if (rs.quoteByte !== undefined) {
            dispatch[rs.quoteByte]! |= bit;
          }
          break;
        case RuleKind.Word:
          switch (rs.wordClass ?? WordClass.Ident) {
            case WordClass.Ident:
            case WordClass.HyphenIdent:
              for (let b = 0; b < 256; b++) {
                if (isIdentStart(b)) dispatch[b]! |= bit;
              }
              break;
            case WordClass.CssIdent:
              for (let b = 0; b < 256; b++) {
                if (isIdentStart(b) || b === 45) dispatch[b]! |= bit;
              }
              break;
            case WordClass.TomlKey:
              for (let b = 0; b < 256; b++) {
                if (isIdentStart(b) || isDigit(b)) dispatch[b]! |= bit;
              }
              break;
            case WordClass.Bareword:
            case WordClass.ToEol:
              for (let b = 0; b < 256; b++) {
                if (!stopMask || stopMask[b] === 0) dispatch[b]! |= bit;
              }
              break;
          }
          break;
        case RuleKind.Number:
          for (let b = 48; b <= 57; b++) dispatch[b]! |= bit;
          switch (rs.numStyle ?? NumStyle.Standard) {
            case NumStyle.TomlSignedNum:
              dispatch[43]! |= bit;
              dispatch[45]! |= bit;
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

      return {
        spec: rs,
        litsLower,
        boundaryMask,
        delimMask,
        stopMask,
        unitSinglePct,
      };
    });
    return { spec: ms, dispatch, rules };
  });
  return { tables, modes };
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

function isPSVarCont(c: number): boolean {
  return isASCIIAlnum(c) || c === 95 || c === 58;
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
  bc: BodyClass,
  closeByte: number,
): number {
  const n = src.length;
  switch (bc) {
    case BodyClass.NextRune:
      return pos + 1 < n ? nextCodePointEnd(src, pos + 1) : 0;
    case BodyClass.BatPercent: {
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
      if (pos + 1 < n && isIdentStart(src.charCodeAt(pos + 1))) {
        let end = pos + 2;
        while (end < n && isIdentCont(src.charCodeAt(end))) end++;
        if (end < n && src.charCodeAt(end) === 37) return end + 1;
      }
      return 0;
    }
    case BodyClass.Ident: {
      if (pos + 1 >= n || !isIdentStart(src.charCodeAt(pos + 1))) return 0;
      let end = pos + 2;
      while (end < n && isIdentCont(src.charCodeAt(end))) end++;
      return matchCloseByte(src, end, closeByte);
    }
    case BodyClass.HyphenIdent: {
      if (pos + 1 >= n || !isIdentStart(src.charCodeAt(pos + 1))) return 0;
      let end = pos + 2;
      while (end < n && isHyphenIdentCont(src.charCodeAt(end))) end++;
      return matchCloseByte(src, end, closeByte);
    }
    case BodyClass.CssDotIdent: {
      if (pos + 1 >= n) return 0;
      const next = src.charCodeAt(pos + 1);
      if (!isIdentStart(next) && next !== 45) return 0;
      let end = pos + 2;
      while (end < n && isHyphenIdentCont(src.charCodeAt(end))) end++;
      return end;
    }
    case BodyClass.AsciiAlpha: {
      if (pos + 1 >= n || !isASCIIAlpha(src.charCodeAt(pos + 1))) return 0;
      let end = pos + 2;
      while (end < n && isASCIIAlpha(src.charCodeAt(end))) end++;
      return end;
    }
    case BodyClass.AsciiAlnum: {
      if (pos + 1 >= n || !isASCIIAlnum(src.charCodeAt(pos + 1))) return 0;
      let end = pos + 2;
      while (end < n && isASCIIAlnum(src.charCodeAt(end))) end++;
      return end;
    }
    case BodyClass.PsVar: {
      if (pos + 1 >= n || !isPSVarCont(src.charCodeAt(pos + 1))) return 0;
      let end = pos + 2;
      while (end < n && isPSVarCont(src.charCodeAt(end))) end++;
      return end;
    }
    case BodyClass.PsVarIdent: {
      if (pos + 1 >= n || !isIdentStart(src.charCodeAt(pos + 1))) return 0;
      let end = pos + 2;
      while (end < n && isPSVarCont(src.charCodeAt(end))) end++;
      return end;
    }
    case BodyClass.DotIdent: {
      if (pos + 1 >= n || !isIdentStart(src.charCodeAt(pos + 1))) return 0;
      let end = pos + 2;
      while (end < n && (isIdentCont(src.charCodeAt(end)) || src.charCodeAt(end) === 46)) {
        end++;
      }
      return end;
    }
    case BodyClass.NonSpace: {
      if (pos + 1 >= n || isWordSpace(src.charCodeAt(pos + 1))) return 0;
      let end = pos + 2;
      while (end < n && !isWordSpace(src.charCodeAt(end))) end++;
      return end;
    }
  }
}

function matchLit(
  src: string,
  pos: number,
  pat: string,
  patLower: string | undefined,
): boolean {
  if (pos + pat.length > src.length) return false;
  if (patLower === undefined) return src.startsWith(pat, pos);
  return src.slice(pos, pos + pat.length).toLowerCase() === patLower;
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

function scanTOMLNumber(src: string, pos: number, signed: boolean): number {
  const n = src.length;
  let i = pos;
  if (signed) {
    if (i + 1 >= n || !isDigit(src.charCodeAt(i + 1))) return 0;
    i += 2;
    while (i < n) {
      const c = src.charCodeAt(i);
      if (isDigit(c) || c === 46 || c === 95 || c === 101 || c === 69) i++;
      else break;
    }
    return i;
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
      c === 111 ||
      c === 98
    ) {
      i++;
    } else {
      break;
    }
  }
  return i;
}

function lookupWordTrans(
  w: string,
  list: readonly WordTrans[] | undefined,
): ModalTrans | undefined {
  if (!list) return undefined;
  const low = w.toLowerCase();
  for (const wt of list) {
    if (low === wt.word) return wt.trans;
  }
  return undefined;
}

function execRule(
  src: string,
  pos: number,
  lineStart: boolean,
  cr: CompiledRule,
  tables: readonly WordTable[],
  e: Emitter,
): [number, ModalTrans] | undefined {
  const n = src.length;
  const rs = cr.spec;

  if (rs.atLineStart && !lineStart) return undefined;
  if (rs.lineStartOrSpace && !lineStart && pos + 1 < n && !isWordSpace(src.charCodeAt(pos + 1))) {
    return undefined;
  }
  if (rs.prevBoundary && pos > 0 && cr.boundaryMask![src.charCodeAt(pos - 1)] === 0) {
    return undefined;
  }
  if (rs.prevNot === PrevNot.IdentCont && pos > 0 && isIdentCont(src.charCodeAt(pos - 1))) {
    return undefined;
  }
  if (rs.prevNot === PrevNot.HyphenIdentCont && pos > 0 && isHyphenIdentCont(src.charCodeAt(pos - 1))) {
    return undefined;
  }

  const defTrans = rs.trans ?? TR_STAY;
  const emit = rs.emit ?? TokenKind.Plain;

  switch (rs.kind) {
    case RuleKind.Lit: {
      if (!rs.lits) return undefined;
      for (let li = 0; li < rs.lits.length; li++) {
        const lit = rs.lits[li]!;
        if (matchLit(src, pos, lit, cr.litsLower?.[li])) {
          const end = pos + lit.length;
          if (emit !== TokenKind.Plain) e.emit(pos, end, emit);
          return [end, defTrans];
        }
      }
      return undefined;
    }
    case RuleKind.CommentEol: {
      if (!rs.lits) return undefined;
      for (let li = 0; li < rs.lits.length; li++) {
        const pat = rs.lits[li]!;
        if (matchLit(src, pos, pat, cr.litsLower?.[li])) {
          const after = pos + pat.length;
          if (rs.requireSpaceOrEOF && after < n && !isWordSpace(src.charCodeAt(after))) {
            continue;
          }
          const nl = src.indexOf("\n", after);
          const end = nl >= 0 ? nl : n;
          if (rs.emitTodo) emitCommentWithTodo(src, pos, end, e);
          else e.emit(pos, end, TokenKind.Comment);
          return [end, defTrans];
        }
      }
      return undefined;
    }
    case RuleKind.CommentBlock: {
      const open = rs.open!;
      if (!src.startsWith(open, pos)) return undefined;
      const cur = new Cursor(src, pos + open.length);
      if (rs.nested) cur.scanNestedComment(open, rs.close!);
      else cur.scanUntil(rs.close!);
      if (rs.emitTodo) emitCommentWithTodo(src, pos, cur.pos, e);
      else e.emit(pos, cur.pos, TokenKind.Comment);
      return [cur.pos, defTrans];
    }
    case RuleKind.Quoted: {
      const q = rs.quoteByte!;
      if (rs.toEol) {
        const nl = src.indexOf("\n", pos + 1);
        let end = nl >= 0 ? nl : n;
        if (rs.reqNonEmptyUnclose) {
          const closeIdx = src.indexOf(String.fromCharCode(q), pos + 1);
          if (closeIdx >= 0 && closeIdx < end) end = closeIdx + 1;
          else if (pos + 1 >= end) return undefined;
        }
        e.emit(pos, end, emit);
        return [end, defTrans];
      }
      if (rs.triple) {
        if (pos + 2 >= n || src.charCodeAt(pos + 1) !== q || src.charCodeAt(pos + 2) !== q) {
          return undefined;
        }
        const closeSeq = src.slice(pos, pos + 3);
        const end = scanStringKind(src, pos, pos + 3, closeSeq, true, true, false, false, emit, e);
        return [end, defTrans];
      }
      if (!rs.emitEscapes && !rs.doubledQuote && !rs.lookaheadColonProp) {
        const cur = new Cursor(src, pos);
        cur.scanQuoted(q, !!rs.multiline, !!rs.raw);
        if (emit !== TokenKind.Plain) e.emit(pos, cur.pos, emit);
        return [cur.pos, defTrans];
      }
      let kind = emit;
      if (rs.lookaheadColonProp) {
        const cur = new Cursor(src, pos);
        cur.scanQuoted(q, !!rs.multiline, !!rs.raw);
        let k = cur.pos;
        while (k < n && (src.charCodeAt(k) === 32 || src.charCodeAt(k) === 9)) k++;
        if (k < n && src.charCodeAt(k) === 58) kind = TokenKind.Property;
      }
      const end = scanStringKind(
        src,
        pos,
        pos + 1,
        String.fromCharCode(q),
        !!rs.multiline,
        !!rs.raw,
        !!rs.escapes,
        !!rs.doubledQuote,
        kind,
        e,
      );
      return [end, defTrans];
    }
    case RuleKind.Balanced: {
      const open = rs.open!;
      if (!src.startsWith(open, pos)) return undefined;
      const cur = new Cursor(src, pos + open.length);
      cur.scanBalanced(open.charCodeAt(open.length - 1), rs.closeByte!, !!rs.handleQuotes);
      if (emit !== TokenKind.Plain) e.emit(pos, cur.pos, emit);
      return [cur.pos, defTrans];
    }
    case RuleKind.Prefixed: {
      const end = scanPrefixedBody(src, pos, rs.bodyClass ?? BodyClass.Ident, rs.closeByte ?? 0);
      if (end === 0) return undefined;
      if (rs.suffixColonConsume && end < n && src.charCodeAt(end) === 58) {
        e.emit(pos, end + 1, rs.suffixColonKind!);
        return [end + 1, rs.suffixColonTrans ?? TR_STAY];
      }
      const body = src.slice(pos + 1, end);
      let tr = defTrans;
      let kind = emit;
      if (rs.tableIdx !== undefined && rs.tableIdx >= 0) {
        const k = tables[rs.tableIdx]!.lookup(body);
        if (k !== TokenKind.Plain) {
          kind = k;
          tr = lookupWordTrans(body, rs.wordTrans) ?? defTrans;
        }
      } else if (rs.hexColorCheck && isHexColor(src, pos + 1, end)) {
        kind = TokenKind.Number;
      }
      if (kind !== TokenKind.Plain) e.emit(pos, end, kind);
      return [end, tr];
    }
    case RuleKind.Word: {
      let end = pos;
      let valEnd = pos;
      switch (rs.wordClass ?? WordClass.Ident) {
        case WordClass.Ident:
          end++;
          while (end < n && isIdentCont(src.charCodeAt(end))) end++;
          valEnd = end;
          break;
        case WordClass.HyphenIdent:
        case WordClass.CssIdent:
          end++;
          while (end < n && isHyphenIdentCont(src.charCodeAt(end))) end++;
          valEnd = end;
          break;
        case WordClass.TomlKey:
          end++;
          while (end < n && (isIdentCont(src.charCodeAt(end)) || src.charCodeAt(end) === 45)) {
            end++;
          }
          valEnd = end;
          break;
        case WordClass.Bareword:
          while (end < n && cr.stopMask![src.charCodeAt(end)] === 0) end++;
          if (end === pos) return undefined;
          valEnd = end;
          break;
        case WordClass.ToEol: {
          let foundDelim = false;
          while (end < n && src.charCodeAt(end) !== 10) {
            if (rs.requireDelim && cr.delimMask![src.charCodeAt(end)] !== 0) {
              foundDelim = true;
              break;
            }
            end++;
          }
          if (rs.requireDelim && (!foundDelim || end === pos)) return undefined;
          valEnd = end;
          if (rs.trimRight) {
            while (valEnd > pos && isWordSpace(src.charCodeAt(valEnd - 1))) valEnd--;
            if (valEnd === pos) return undefined;
          }
          break;
        }
      }

      if (rs.suffixColonConsume && end < n && src.charCodeAt(end) === 58) {
        e.emit(pos, end + 1, rs.suffixColonKind!);
        return [end + 1, rs.suffixColonTrans ?? TR_STAY];
      }
      if (rs.lookaheadColonKind !== undefined && rs.lookaheadColonKind !== TokenKind.Plain) {
        let k = end;
        while (k < n && (src.charCodeAt(k) === 32 || src.charCodeAt(k) === 9)) k++;
        if (k < n && src.charCodeAt(k) === 58 && (k + 1 >= n || src.charCodeAt(k + 1) !== 58)) {
          e.emit(pos, valEnd, rs.lookaheadColonKind);
          return [end, defTrans];
        }
      }

      const w = src.slice(pos, valEnd);
      if (rs.tableIdx !== undefined && rs.tableIdx >= 0) {
        const k = tables[rs.tableIdx]!.lookup(w);
        if (k !== TokenKind.Plain) {
          let matched = true;
          if (cr.delimMask) {
            let p = end;
            while (p < n && (src.charCodeAt(p) === 32 || src.charCodeAt(p) === 9)) p++;
            matched = p === n || cr.delimMask[src.charCodeAt(p)] !== 0;
          }
          if (matched) {
            e.emit(pos, valEnd, k);
            const wt = lookupWordTrans(w, rs.wordTrans);
            return [end, wt ?? defTrans];
          }
        }
        if (rs.requireTableHit) return undefined;
      }

      if (rs.callParenNoSpace && end < n && src.charCodeAt(end) === 40) {
        e.emit(pos, valEnd, TokenKind.Func);
        return [end, defTrans];
      }
      if (rs.callParenSpaces && hasCallParen(src, end)) {
        e.emit(pos, valEnd, TokenKind.Func);
        return [end, defTrans];
      }

      switch (rs.fallback ?? WordFallback.None) {
        case WordFallback.Emit:
          if (rs.fallbackKind !== undefined && rs.fallbackKind !== TokenKind.Plain) {
            e.emit(pos, valEnd, rs.fallbackKind);
          }
          break;
        case WordFallback.StrictNumber:
          if (looksLikeNumber(w)) e.emit(pos, valEnd, TokenKind.Number);
          break;
        case WordFallback.StrictNumberOrString:
          if (looksLikeNumber(w)) e.emit(pos, valEnd, TokenKind.Number);
          else e.emit(pos, end, TokenKind.String);
          break;
      }
      return [end, defTrans];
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
          end = scanTOMLNumber(src, pos, false);
          break;
        case NumStyle.TomlSignedNum:
          end = scanTOMLNumber(src, pos, true);
          if (end === 0) return undefined;
          break;
        case NumStyle.JsonNum: {
          if (src.charCodeAt(end) === 45) end++;
          while (end < n && isHexOrNumByte(src.charCodeAt(end))) end++;
          const kind =
            end > pos + 1 || isDigit(src.charCodeAt(pos))
              ? TokenKind.Number
              : TokenKind.Operator;
          e.emit(pos, end, kind);
          return [end, defTrans];
        }
        case NumStyle.CssNum: {
          if (src.charCodeAt(end) === 46) {
            if (end + 1 >= n || !isDigit(src.charCodeAt(end + 1))) return undefined;
            end++;
          }
          while (end < n && (isDigit(src.charCodeAt(end)) || src.charCodeAt(end) === 46)) end++;
          while (end < n) {
            const c = src.charCodeAt(end);
            if ((c >= 97 && c <= 122) || c === 37) end++;
            else break;
          }
          break;
        }
        case NumStyle.AsmDollarNum:
          if (pos + 1 < n && isDigit(src.charCodeAt(pos + 1))) {
            end = scanNumber(src, pos + 1);
          } else if (pos + 1 < n && isHexDigit(src.charCodeAt(pos + 1))) {
            end = pos + 2;
            while (end < n && isHexDigit(src.charCodeAt(end))) end++;
          } else {
            return undefined;
          }
          break;
      }
      e.emit(pos, end, TokenKind.Number);
      return [end, defTrans];
    }
    case RuleKind.SpanToEol: {
      const open = rs.open!;
      if (!src.startsWith(open, pos)) return undefined;
      let j = pos + open.length;
      if (rs.repeatPrefix && open.length === 1) {
        const b = open.charCodeAt(0);
        while (j < n && src.charCodeAt(j) === b) j++;
      }
      if (rs.requireSpaceAfter && (j >= n || (src.charCodeAt(j) !== 32 && src.charCodeAt(j) !== 9))) {
        return undefined;
      }
      let end = j;
      while (end < n && src.charCodeAt(end) !== 10 && (!cr.stopMask || cr.stopMask[src.charCodeAt(end)] === 0)) {
        end++;
      }
      if (rs.trimRight) {
        while (end > pos && (src.charCodeAt(end - 1) === 32 || src.charCodeAt(end - 1) === 9)) end--;
      }
      e.emit(pos, end, emit);
      return [end, defTrans];
    }
  }
}

function applyTrans(mode: number, sp: { v: number }, stack: Uint8Array, tr: ModalTrans): number {
  switch (tr.op) {
    case TransOp.Set:
      return tr.mode;
    case TransOp.Push:
      if (sp.v < 32) {
        const ret = tr.retMode ?? 0xff;
        stack[sp.v++] = ret === 0xff ? mode : ret;
      }
      return tr.mode;
    case TransOp.Pop:
      if (sp.v > 0) return stack[--sp.v]!;
      return tr.mode;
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
      const rIdx = 31 - Math.clz32(lsb);
      mask ^= lsb;
      const res = execRule(src, i, lineStart, m.rules[rIdx]!, cm.tables, e);
      if (res !== undefined) {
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
    if (m.spec.defaultKind !== undefined && m.spec.defaultKind !== TokenKind.Plain) {
      e.emit(i, i + 1, m.spec.defaultKind);
    }
    i++;
    lineStart = false;
  }
}
