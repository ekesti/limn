import { findByte2, scanEscape } from "../cursor.js";
import type { Emitter } from "../engine.js";
import { TokenKind } from "../token.js";
import {
  execRes,
  matchPrefixFold,
  QESC_BACKSLASH,
  QESC_DOUBLED,
  QESC_NONE,
  QF_ESC_MASK,
  QF_HAS_PREFIX,
  QF_MULTILINE,
  QF_PREFIX_FOLD,
  QF_TRIPLE,
  type QuotedRule,
} from "./format.js";

export function execQuoted(src: string, pos: number, r: QuotedRule, e: Emitter): boolean {
  const n = src.length;
  const flags = r.flags;
  const q = r.quoteByte;
  let bodyPos = pos + 1;
  if (flags & QF_HAS_PREFIX) {
    const fold = (flags & QF_PREFIX_FOLD) !== 0;
    if (fold ? !matchPrefixFold(src, pos, r.prefix) : !src.startsWith(r.prefix, pos)) {
      return false;
    }
    const qPos = pos + r.prefix.length;
    if (qPos >= n || src.charCodeAt(qPos) !== q) return false;
    bodyPos = qPos + 1;
  }

  const escMode = flags & QF_ESC_MASK;
  const multiline = (flags & QF_MULTILINE) !== 0;

  if (flags & QF_TRIPLE) {
    if (bodyPos + 1 >= n || src.charCodeAt(bodyPos) !== q || src.charCodeAt(bodyPos + 1) !== q) {
      return false;
    }
    execRes.end = scanTripleQuoted(src, pos, bodyPos + 2, r.tripleClose, escMode, r.escFlags, r.emit, e);
    execRes.tr = r.trans;
    return true;
  }

  let end: number;
  if (escMode === QESC_DOUBLED) {
    end = scanDoubledQuoted(src, pos, bodyPos, q, r.quoteStr, multiline, r.emit, e);
  } else if (escMode === QESC_NONE) {
    if (multiline) {
      const idx = src.indexOf(r.quoteStr, bodyPos);
      end = idx >= 0 ? idx + 1 : n;
    } else {
      const j = findByte2(src, bodyPos, q, 10);
      end = j < n && src.charCodeAt(j) === q ? j + 1 : j;
    }
    e.emitVM(pos, end, r.emit);
  } else {
    end = scanQuotedBackslash(
      src,
      pos,
      bodyPos,
      q,
      r.quoteStr,
      multiline,
      escMode === QESC_BACKSLASH,
      r.escFlags,
      r.emit,
      e,
    );
  }
  execRes.end = end;
  execRes.tr = r.trans;
  return true;
}

function scanDoubledQuoted(
  src: string,
  start: number,
  bodyPos: number,
  q: number,
  qStr: string,
  multiline: boolean,
  kind: TokenKind,
  e: Emitter,
): number {
  const n = src.length;
  let segStart = start;
  let i = bodyPos;
  while (i < n) {
    let j: number;
    if (multiline) {
      const idx = src.indexOf(qStr, i);
      if (idx < 0) break;
      j = idx;
    } else {
      j = findByte2(src, i, q, 10);
      if (j >= n) break;
    }
    if (src.charCodeAt(j) === q) {
      if (j + 1 < n && src.charCodeAt(j + 1) === q) {
        if (j > segStart) e.emitVM(segStart, j, kind);
        e.emitVM(j, j + 2, TokenKind.Escape);
        i = j + 2;
        segStart = i;
        continue;
      }
      e.emitVM(segStart, j + 1, kind);
      return j + 1;
    }
    if (j > segStart) e.emitVM(segStart, j, kind);
    return j;
  }
  if (n > segStart) e.emitVM(segStart, n, kind);
  return n;
}

function findQuotedLong(
  src: string,
  j: number,
  qStr: string,
  multiline: boolean,
  e: Emitter,
): number {
  const qIdx = src.indexOf(qStr, j);
  let bs = e._bsPos;
  if (bs !== -1 && bs < j) bs = e._bsPos = src.indexOf("\\", j);
  let nl = -1;
  if (!multiline) {
    nl = e._nlPos;
    if (nl !== -1 && nl < j) nl = e._nlPos = src.indexOf("\n", j);
  }
  let stop = qIdx >= 0 ? qIdx : src.length;
  if (bs >= 0 && bs < stop) stop = bs;
  if (nl >= 0 && nl < stop) stop = nl;
  return stop;
}

function scanQuotedBackslash(
  src: string,
  start: number,
  bodyPos: number,
  q: number,
  qStr: string,
  multiline: boolean,
  emitEsc: boolean,
  escFlags: number,
  kind: TokenKind,
  e: Emitter,
): number {
  const n = src.length;
  const stop3 = multiline ? q : 10;
  let j = bodyPos;
  const fastEnd = j + 32 < n ? j + 32 : n;
  while (j < fastEnd) {
    const c = src.charCodeAt(j);
    if (c === q || c === 92 || c === stop3) break;
    j++;
  }
  if (j === fastEnd && j < n) j = findQuotedLong(src, j, qStr, multiline, e);
  if (j < n && src.charCodeAt(j) === q) {
    e.emitVM(start, j + 1, kind);
    return j + 1;
  }
  if (j >= n || src.charCodeAt(j) === 10) {
    if (j > start) e.emitVM(start, j, kind);
    return j;
  }
  return scanQuotedEscapes(src, start, j, q, qStr, stop3, multiline, emitEsc, escFlags, kind, e);
}

function scanQuotedEscapes(
  src: string,
  start: number,
  j: number,
  q: number,
  qStr: string,
  stop3: number,
  multiline: boolean,
  emitEsc: boolean,
  escFlags: number,
  kind: TokenKind,
  e: Emitter,
): number {
  const n = src.length;
  let segStart = start;
  while (j + 1 < n) {
    if (emitEsc) {
      if (j > segStart) e.emitVM(segStart, j, kind);
      const escEnd = scanEscape(src, j, escFlags);
      e.emitVM(j, escEnd, TokenKind.Escape);
      j = escEnd;
      segStart = j;
    } else if (!multiline && src.charCodeAt(j + 1) === 10) {
      j++;
    } else {
      j += 2;
    }
    const fastEnd = j + 32 < n ? j + 32 : n;
    while (j < fastEnd) {
      const c = src.charCodeAt(j);
      if (c === q || c === 92 || c === stop3) break;
      j++;
    }
    if (j === fastEnd && j < n) j = findQuotedLong(src, j, qStr, multiline, e);
    if (j >= n) break;
    const c = src.charCodeAt(j);
    if (c === q) {
      e.emitVM(segStart, j + 1, kind);
      return j + 1;
    }
    if (c === 10) {
      if (j > segStart) e.emitVM(segStart, j, kind);
      return j;
    }
  }
  if (n > segStart) e.emitVM(segStart, n, kind);
  return n;
}

function scanTripleQuoted(
  src: string,
  start: number,
  bodyPos: number,
  closeDelim: string,
  escMode: number,
  escFlags: number,
  kind: TokenKind,
  e: Emitter,
): number {
  const n = src.length;
  const c0 = closeDelim.charCodeAt(0);
  const clen = closeDelim.length;
  if (escMode === QESC_NONE) {
    const idx = src.indexOf(closeDelim, bodyPos);
    let end = idx >= 0 ? idx + clen : n;
    for (let extra = 0; extra < 2 && end < n && src.charCodeAt(end) === c0; extra++) {
      end++;
    }
    e.emitVM(start, end, kind);
    return end;
  }

  const emitEsc = escMode === QESC_BACKSLASH;
  let segStart = start;
  let i = bodyPos;
  while (i < n) {
    i = findByte2(src, i, c0, 92);
    if (i >= n) break;
    const c = src.charCodeAt(i);
    if (c === c0) {
      if (src.startsWith(closeDelim, i)) {
        let end = i + clen;
        for (let extra = 0; extra < 2 && end < n && src.charCodeAt(end) === c0; extra++) {
          end++;
        }
        e.emitVM(segStart, end, kind);
        return end;
      }
      i++;
      continue;
    }
    if (i + 1 >= n) break;
    if (emitEsc) {
      if (i > segStart) e.emitVM(segStart, i, kind);
      const escEnd = scanEscape(src, i, escFlags);
      e.emitVM(i, escEnd, TokenKind.Escape);
      i = escEnd;
      segStart = i;
    } else {
      i += 2;
    }
  }
  if (n > segStart) e.emitVM(segStart, n, kind);
  return n;
}
