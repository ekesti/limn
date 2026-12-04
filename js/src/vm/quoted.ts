import { scanEscape } from "../cursor.js";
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

const QUOTE_CLASS = /* @__PURE__ */ (() => {
  const t = new Uint8Array(256);
  t[10] = 1 << 0;
  t[92] = 1 << 1;
  t[34] = 1 << 2;
  t[39] = 1 << 3;
  t[96] = 1 << 4;
  return t;
})();

export function quoteStopMask(q: number, multiline: boolean): number {
  const base = (1 << 1) | (multiline ? 0 : 1 << 0);
  if (q === 34) return base | (1 << 2);
  if (q === 39) return base | (1 << 3);
  if (q === 96) return base | (1 << 4);
  return 0;
}

export function execQuoted(src: string, pos: number, r: QuotedRule, e: Emitter): boolean {
  const n = src.length;
  const flags = r.flags;
  const q = r.quoteByte;
  let bodyPos = pos + 1;
  if (flags & QF_HAS_PREFIX) {
    if (flags & QF_PREFIX_FOLD ? !matchPrefixFold(src, pos, r.prefix) : !src.startsWith(r.prefix, pos)) {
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
    const closeSeq = src.slice(bodyPos - 1, bodyPos + 2);
    execRes.end = scanTripleQuoted(src, pos, bodyPos + 2, closeSeq, escMode, r.escFlags, r.emit, e);
    execRes.tr = r.trans;
    return true;
  }

  if (escMode === QESC_DOUBLED) {
    execRes.end = scanDoubledQuoted(src, pos, bodyPos, q, multiline, r.emit, e);
    execRes.tr = r.trans;
    return true;
  }

  if (escMode === QESC_NONE) {
    const end = scanRawQuoted(src, bodyPos, q, multiline);
    e.emit(pos, end, r.emit);
    execRes.end = end;
    execRes.tr = r.trans;
    return true;
  }

  execRes.end = scanFastBackslashQuoted(
    src,
    pos,
    bodyPos,
    q,
    multiline,
    r.stopMask,
    escMode === QESC_BACKSLASH,
    r.escFlags,
    r.emit,
    e,
  );
  execRes.tr = r.trans;
  return true;
}

export function scanFastQuoted(src: string, pos: number, r: QuotedRule, e: Emitter): number {
  const escMode = r.flags & QF_ESC_MASK;
  const multiline = (r.flags & QF_MULTILINE) !== 0;
  if (escMode === QESC_NONE) {
    const end = scanRawQuoted(src, pos + 1, r.quoteByte, multiline);
    e.emit(pos, end, r.emit);
    return end;
  }
  return scanFastBackslashQuoted(
    src,
    pos,
    pos + 1,
    r.quoteByte,
    multiline,
    r.stopMask,
    escMode === QESC_BACKSLASH,
    r.escFlags,
    r.emit,
    e,
  );
}

function scanFastBackslashQuoted(
  src: string,
  start: number,
  bodyPos: number,
  q: number,
  multiline: boolean,
  stopMask: number,
  emitEsc: boolean,
  escFlags: number,
  kind: TokenKind,
  e: Emitter,
): number {
  if (stopMask !== 0) {
    const n = src.length;
    let j = bodyPos;
    while (j < n) {
      const c = src.charCodeAt(j);
      if (c < 256 && (QUOTE_CLASS[c]! & stopMask) !== 0) break;
      j++;
    }
    if (j < n && src.charCodeAt(j) === 92) {
      return scanQuotedBackslash(src, start, j, q, multiline, emitEsc, escFlags, kind, e);
    }
    const end = j < n && src.charCodeAt(j) === q ? j + 1 : j;
    e.emit(start, end, kind);
    return end;
  }
  return scanQuotedBackslash(src, start, bodyPos, q, multiline, emitEsc, escFlags, kind, e);
}

function scanDoubledQuoted(
  src: string,
  start: number,
  bodyPos: number,
  q: number,
  multiline: boolean,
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
        if (i > segStart) e.emit(segStart, i, kind);
        e.emit(i, i + 2, TokenKind.Escape);
        i += 2;
        segStart = i;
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

function scanRawQuoted(src: string, bodyPos: number, q: number, multiline: boolean): number {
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

function scanQuotedBackslash(
  src: string,
  start: number,
  scanStart: number,
  q: number,
  multiline: boolean,
  emitEsc: boolean,
  escFlags: number,
  kind: TokenKind,
  e: Emitter,
): number {
  const n = src.length;
  let segStart = start;
  let j = scanStart;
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
      if (emitEsc) {
        if (j > segStart) e.emit(segStart, j, kind);
        const escEnd = scanEscape(src, j, escFlags);
        e.emit(j, escEnd, TokenKind.Escape);
        j = escEnd;
        segStart = j;
        continue;
      }
      if (!multiline && src.charCodeAt(j + 1) === 10) {
        j++;
        continue;
      }
      j += 2;
      continue;
    }
    j++;
  }
  if (n > segStart) e.emit(segStart, n, kind);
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
    e.emit(start, end, kind);
    return end;
  }

  const emitEsc = escMode === QESC_BACKSLASH;
  let segStart = start;
  let i = bodyPos;
  while (i < n) {
    const c = src.charCodeAt(i);
    if (c === c0 && src.startsWith(closeDelim, i)) {
      let end = i + clen;
      for (let extra = 0; extra < 2 && end < n && src.charCodeAt(end) === c0; extra++) {
        end++;
      }
      e.emit(segStart, end, kind);
      return end;
    }
    if (c === 92 && i + 1 < n) {
      if (emitEsc) {
        if (i > segStart) e.emit(segStart, i, kind);
        const escEnd = scanEscape(src, i, escFlags);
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
