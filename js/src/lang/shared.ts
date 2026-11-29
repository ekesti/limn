import {
  isDigit,
  isHexDigit,
  isIdentCont,
  scanEscape,
} from "../cursor.js";
import type { Emitter } from "../engine.js";
import { TokenKind } from "../token.js";

export function scanStringDelim(
  src: string,
  start: number,
  bodyPos: number,
  closeDelim: string,
  multiline: boolean,
  raw: boolean,
  escapes: boolean,
  e: Emitter,
): number {
  return scanStringKind(
    src,
    start,
    bodyPos,
    closeDelim,
    multiline,
    raw,
    escapes,
    false,
    TokenKind.String,
    e,
  );
}

export function scanStringKind(
  src: string,
  start: number,
  bodyPos: number,
  closeDelim: string,
  multiline: boolean,
  raw: boolean,
  escapes: boolean,
  doubledQuote: boolean,
  kind: TokenKind,
  e: Emitter,
): number {
  const n = src.length;
  if (raw && !doubledQuote) {
    const idx = src.indexOf(closeDelim, bodyPos);
    if (idx >= 0) {
      let end = idx + closeDelim.length;
      if (!multiline && closeDelim.length === 1) {
        const nl = src.indexOf("\n", bodyPos);
        if (nl >= 0 && nl < idx) {
          end = nl;
        }
      }
      e.emit(start, end, kind);
      return end;
    }
    let end = n;
    if (!multiline) {
      const nl = src.indexOf("\n", bodyPos);
      if (nl >= 0) {
        end = nl;
      }
    }
    e.emit(start, end, kind);
    return end;
  }

  let i = bodyPos;
  let segStart = start;
  const closeCode = closeDelim.length === 1 ? closeDelim.charCodeAt(0) : -1;
  while (i < n) {
    const ch = src.charCodeAt(i);
    if (ch === 10 && !multiline) {
      e.emit(segStart, i, kind);
      return i;
    }
    if (closeCode >= 0) {
      if (ch === closeCode) {
        if (doubledQuote && i + 1 < n && src.charCodeAt(i + 1) === ch) {
          i += 2;
          continue;
        }
        i++;
        e.emit(segStart, i, kind);
        return i;
      }
    } else if (src.startsWith(closeDelim, i)) {
      i += closeDelim.length;
      e.emit(segStart, i, kind);
      return i;
    }
    if (!raw && ch === 92) {
      const escEnd = scanEscape(src, i);
      if (escapes) {
        if (i > segStart) {
          e.emit(segStart, i, kind);
        }
        e.emit(i, escEnd, TokenKind.Escape);
        segStart = escEnd;
      }
      i = escEnd;
      continue;
    }
    i++;
  }
  e.emit(segStart, n, kind);
  return n;
}

export function isASCIIAlpha(c: number): boolean {
  return (c >= 97 && c <= 122) || (c >= 65 && c <= 90);
}

export function isASCIIAlnum(c: number): boolean {
  return isASCIIAlpha(c) || isDigit(c);
}

export function isHyphenIdentCont(c: number): boolean {
  return isIdentCont(c) || c === 45;
}

export function nextCodePointEnd(src: string, pos: number): number {
  if (pos >= src.length) return src.length;
  const c = src.charCodeAt(pos);
  if (c >= 0xd800 && c <= 0xdbff && pos + 1 < src.length) {
    const c2 = src.charCodeAt(pos + 1);
    if (c2 >= 0xdc00 && c2 <= 0xdfff) return pos + 2;
  }
  return pos + 1;
}

export function isHexOrNumByte(c: number): boolean {
  return (
    isHexDigit(c) ||
    c === 46 ||
    c === 120 ||
    c === 88 ||
    c === 43 ||
    c === 45 ||
    c === 95
  );
}

function scanDigitRun(w: string, start: number, hex: boolean): number {
  let i = start;
  const isValid = hex ? isHexDigit : isDigit;
  if (i >= w.length || !isValid(w.charCodeAt(i))) return -1;
  i++;
  while (i < w.length) {
    const c = w.charCodeAt(i);
    if (isValid(c)) {
      i++;
    } else if (c === 95) {
      if (i + 1 >= w.length || !isValid(w.charCodeAt(i + 1))) return -1;
      i++;
    } else {
      break;
    }
  }
  return i;
}

export function looksLikeNumber(w: string): boolean {
  if (w === "") return false;
  let i = 0;
  const first = w.charCodeAt(0);
  if (first === 45 || first === 43) {
    i++;
    if (i >= w.length) return false;
  }
  if (
    i + 1 < w.length &&
    w.charCodeAt(i) === 48 &&
    (w.charCodeAt(i + 1) === 120 || w.charCodeAt(i + 1) === 88)
  ) {
    return scanDigitRun(w, i + 2, true) === w.length;
  }
  i = scanDigitRun(w, i, false);
  if (i < 0) return false;
  if (i < w.length && w.charCodeAt(i) === 46) {
    i = scanDigitRun(w, i + 1, false);
    if (i < 0) return false;
  }
  if (i < w.length && (w.charCodeAt(i) === 101 || w.charCodeAt(i) === 69)) {
    i++;
    if (i < w.length && (w.charCodeAt(i) === 43 || w.charCodeAt(i) === 45)) {
      i++;
    }
    i = scanDigitRun(w, i, false);
    if (i < 0) return false;
  }
  return i === w.length;
}
