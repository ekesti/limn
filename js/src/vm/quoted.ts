import { scanEscape } from "../cursor.js";
import type { Emitter } from "../engine.js";
import { TokenKind } from "../token.js";
import {
  execRes,
  matchPrefixFold,
  QF_COLON_KEY,
  QF_DOUBLED_QUOTE,
  QF_ESCAPES,
  QF_HAS_PREFIX,
  QF_MULTILINE,
  QF_PREFIX_FOLD,
  QF_RAW,
  QF_TRIPLE,
  skipHSpace,
  type VMRule,
} from "./format.js";

export function quotedColonKind(src: string, end: number, base: TokenKind): TokenKind {
  const k = skipHSpace(src, end);
  if (k < src.length && src.charCodeAt(k) === 58) return TokenKind.Property;
  return base;
}

export function execQuoted(src: string, pos: number, r: VMRule, e: Emitter): boolean {
  const n = src.length;
  const sub = r.sub8;
  const q = r.quoteByte;
  let bodyPos = pos + 1;
  if (sub & QF_HAS_PREFIX) {
    if (sub & QF_PREFIX_FOLD ? !matchPrefixFold(src, pos, r.open) : !src.startsWith(r.open, pos)) {
      return false;
    }
    const qPos = pos + r.open.length;
    if (qPos >= n || src.charCodeAt(qPos) !== q) return false;
    bodyPos = qPos + 1;
  }

  const multiline = (sub & QF_MULTILINE) !== 0;
  const raw = (sub & QF_RAW) !== 0;
  const escapes = (sub & QF_ESCAPES) !== 0;

  if (sub & QF_TRIPLE) {
    if (bodyPos + 1 >= n || src.charCodeAt(bodyPos) !== q || src.charCodeAt(bodyPos + 1) !== q) {
      return false;
    }
    const closeSeq = src.slice(bodyPos - 1, bodyPos + 2);
    execRes.end = scanTripleQuoted(src, pos, bodyPos + 2, closeSeq, raw, escapes, r.emit, e);
    execRes.tr = r.trans;
    return true;
  }

  if (sub & QF_DOUBLED_QUOTE) {
    execRes.end = scanDoubledQuoted(src, pos, bodyPos, q, multiline, escapes, r.emit, e);
    execRes.tr = r.trans;
    return true;
  }

  if (raw) {
    const end = scanRawQuoted(src, bodyPos, q, multiline);
    const kind = sub & QF_COLON_KEY ? quotedColonKind(src, end, r.emit) : r.emit;
    e.emit(pos, end, kind);
    execRes.end = end;
    execRes.tr = r.trans;
    return true;
  }

  execRes.end = scanQuotedNonRaw(
    src,
    pos,
    bodyPos,
    q,
    multiline,
    escapes,
    (sub & QF_COLON_KEY) !== 0,
    r.emit,
    e,
  );
  execRes.tr = r.trans;
  return true;
}

function scanDoubledQuoted(
  src: string,
  start: number,
  bodyPos: number,
  q: number,
  multiline: boolean,
  escapes: boolean,
  kind: TokenKind,
  e: Emitter,
): number {
  const n = src.length;
  let segStart = start;
  let i = bodyPos;
  while (i < n) {
    const c = src.charCodeAt(i);
    if (c === q) {
      if (i + 1 < n && src.charCodeAt(i + 1) === q) {
        if (escapes) {
          if (i > segStart) e.emit(segStart, i, kind);
          e.emit(i, i + 2, TokenKind.Escape);
          i += 2;
          segStart = i;
          continue;
        }
        i += 2;
        continue;
      }
      e.emit(segStart, i + 1, kind);
      return i + 1;
    }
    if (c === 10 && !multiline) {
      if (i > segStart) e.emit(segStart, i, kind);
      return i;
    }
    i++;
  }
  if (n > segStart) e.emit(segStart, n, kind);
  return n;
}

export function scanRawQuoted(src: string, bodyPos: number, q: number, multiline: boolean): number {
  const qStr = String.fromCharCode(q);
  const idx = src.indexOf(qStr, bodyPos);
  if (idx >= 0) {
    if (multiline) return idx + 1;
    const nl = src.indexOf("\n", bodyPos);
    return nl >= 0 && nl < idx ? nl : idx + 1;
  }
  if (!multiline) {
    const nl = src.indexOf("\n", bodyPos);
    if (nl >= 0) return nl;
  }
  return src.length;
}

export function scanQuotedEscTail(
  src: string,
  start: number,
  escPos: number,
  q: number,
  multiline: boolean,
  kind: TokenKind,
  e: Emitter,
): number {
  const n = src.length;
  let segStart = start;
  let j = escPos;
  while (j < n) {
    const c = src.charCodeAt(j);
    if (c === q) {
      e.emit(segStart, j + 1, kind);
      return j + 1;
    }
    if (c === 10 && !multiline) {
      if (j > segStart) e.emit(segStart, j, kind);
      return j;
    }
    if (c === 92 && j + 1 < n) {
      if (j > segStart) e.emit(segStart, j, kind);
      const escEnd = scanEscape(src, j);
      e.emit(j, escEnd, TokenKind.Escape);
      j = escEnd;
      segStart = j;
      continue;
    }
    j++;
  }
  if (n > segStart) e.emit(segStart, n, kind);
  return n;
}

export function scanQuotedNonRaw(
  src: string,
  pos: number,
  scanStart: number,
  q: number,
  multiline: boolean,
  escapes: boolean,
  colonKey: boolean,
  emit: TokenKind,
  e: Emitter,
): number {
  const n = src.length;
  let i = scanStart;
  let hasEsc = false;
  while (i < n) {
    const c = src.charCodeAt(i);
    if (c === q) {
      i++;
      break;
    }
    if (c === 10 && !multiline) break;
    if (c === 92 && i + 1 < n) {
      if (escapes) {
        hasEsc = true;
        i = scanEscape(src, i);
      } else {
        i += 2;
      }
      continue;
    }
    i++;
  }
  const kind = colonKey ? quotedColonKind(src, i, emit) : emit;
  if (!hasEsc) {
    e.emit(pos, i, kind);
    return i;
  }
  let segStart = pos;
  let j = scanStart;
  while (j < i) {
    const c = src.charCodeAt(j);
    if (c === q) break;
    if (c === 92 && j + 1 < i) {
      if (j > segStart) e.emit(segStart, j, kind);
      const escEnd = scanEscape(src, j);
      e.emit(j, escEnd, TokenKind.Escape);
      j = escEnd;
      segStart = j;
      continue;
    }
    j++;
  }
  if (i > segStart) e.emit(segStart, i, kind);
  return i;
}

function scanTripleQuoted(
  src: string,
  start: number,
  bodyPos: number,
  closeDelim: string,
  raw: boolean,
  escapes: boolean,
  kind: TokenKind,
  e: Emitter,
): number {
  const n = src.length;
  if (raw) {
    const idx = src.indexOf(closeDelim, bodyPos);
    const end = idx >= 0 ? idx + closeDelim.length : n;
    e.emit(start, end, kind);
    return end;
  }

  const c0 = closeDelim.charCodeAt(0);
  const clen = closeDelim.length;
  let segStart = start;
  let i = bodyPos;
  while (i < n) {
    const c = src.charCodeAt(i);
    if (c === c0 && src.startsWith(closeDelim, i)) {
      const end = i + clen;
      e.emit(segStart, end, kind);
      return end;
    }
    if (c === 92 && i + 1 < n) {
      if (escapes) {
        if (i > segStart) e.emit(segStart, i, kind);
        const escEnd = scanEscape(src, i);
        e.emit(i, escEnd, TokenKind.Escape);
        i = escEnd;
        segStart = i;
        continue;
      }
      i += 2;
      continue;
    }
    i++;
  }
  if (n > segStart) e.emit(segStart, n, kind);
  return n;
}
