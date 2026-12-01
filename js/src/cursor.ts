import type { Emitter } from "./engine.js";
import { TokenKind } from "./token.js";
import type { WordTable } from "./wordtable.js";

function isIdentCont(c: number): boolean {
  return (
    (c >= 97 && c <= 122) ||
    (c >= 65 && c <= 90) ||
    (c >= 48 && c <= 57) ||
    c === 95 ||
    c >= 0x80
  );
}

/** Reports whether code unit c is an ASCII decimal digit. */
export function isDigit(c: number): boolean {
  return c >= 48 && c <= 57;
}

function isHexDigit(c: number): boolean {
  return (c >= 48 && c <= 57) || (c >= 97 && c <= 102) || (c >= 65 && c <= 70);
}

export function scanNestedComment(
  src: string,
  pos: number,
  open: string,
  close: string,
): number {
  const n = src.length;
  let depth = 1;
  while (pos < n && depth > 0) {
    const closeIdx = src.indexOf(close, pos);
    if (closeIdx < 0) {
      return n;
    }
    const openIdx = src.indexOf(open, pos);
    if (openIdx >= 0 && openIdx < closeIdx) {
      depth++;
      pos = openIdx + open.length;
      continue;
    }
    depth--;
    pos = closeIdx + close.length;
  }
  return pos;
}

/** Emits span [start, end) with baseKind, replacing standalone word hits from wt with their mapped TokenKind. */
export function emitSpanWithTable(
  src: string,
  start: number,
  end: number,
  baseKind: TokenKind,
  wt: WordTable,
  e: Emitter,
): void {
  if (start >= end) {
    return;
  }
  const minB = wt.minFirst;
  const maxB = wt.maxFirst;
  if (minB > maxB) {
    e.emit(start, end, baseKind);
    return;
  }
  const lm = wt.lenMask;
  let cur = start;
  for (let i = start; i < end; i++) {
    const ch = src.charCodeAt(i);
    if (ch < minB || ch > maxB || (ch < 128 && lm[ch] === 0)) {
      continue;
    }
    if (i > start && isIdentCont(src.charCodeAt(i - 1))) {
      continue;
    }
    let j = i + 1;
    while (j < end && isIdentCont(src.charCodeAt(j))) {
      j++;
    }
    const k = wt.lookupSpan(src, i, j);
    if (k !== TokenKind.Plain) {
      if (i > cur) {
        e.emit(cur, i, baseKind);
      }
      e.emit(i, j, k);
      cur = j;
    }
    i = j - 1;
  }
  if (cur < end) {
    e.emit(cur, end, baseKind);
  }
}

/** Scans a numeric literal (decimal, 0x/0b/0o, leading-dot float, exponent). */
export function scanNumber(src: string, pos: number): number {
  const n = src.length;
  let i = pos;
  if (i + 1 < n && src.charCodeAt(i) === 48) {
    const next = src.charCodeAt(i + 1);
    if (next === 120 || next === 88) {
      i += 2;
      while (
        i < n &&
        (isHexDigit(src.charCodeAt(i)) || src.charCodeAt(i) === 95)
      ) {
        i++;
      }
      return i;
    }
    if (next === 98 || next === 66) {
      i += 2;
      while (i < n) {
        const ch = src.charCodeAt(i);
        if (ch === 48 || ch === 49 || ch === 95) {
          i++;
        } else {
          break;
        }
      }
      return i;
    }
    if (next === 111 || next === 79) {
      i += 2;
      while (i < n) {
        const ch = src.charCodeAt(i);
        if ((ch >= 48 && ch <= 55) || ch === 95) {
          i++;
        } else {
          break;
        }
      }
      return i;
    }
  }

  if (i < n && src.charCodeAt(i) === 46) {
    i++;
    while (i < n && (isDigit(src.charCodeAt(i)) || src.charCodeAt(i) === 95)) {
      i++;
    }
  } else {
    while (i < n && (isDigit(src.charCodeAt(i)) || src.charCodeAt(i) === 95)) {
      i++;
    }
    if (
      i + 1 < n &&
      src.charCodeAt(i) === 46 &&
      src.charCodeAt(i + 1) !== 46 &&
      isDigit(src.charCodeAt(i + 1))
    ) {
      i++;
      while (
        i < n &&
        (isDigit(src.charCodeAt(i)) || src.charCodeAt(i) === 95)
      ) {
        i++;
      }
    }
  }

  if (i < n && (src.charCodeAt(i) === 101 || src.charCodeAt(i) === 69)) {
    let j = i + 1;
    if (j < n && (src.charCodeAt(j) === 43 || src.charCodeAt(j) === 45)) {
      j++;
    }
    if (j < n && isDigit(src.charCodeAt(j))) {
      i = j;
      while (
        i < n &&
        (isDigit(src.charCodeAt(i)) || src.charCodeAt(i) === 95)
      ) {
        i++;
      }
    }
  }

  return i;
}

/** Scans a backslash escape sequence starting at '\\' in src at pos. */
export function scanEscape(src: string, pos: number): number {
  const n = src.length;
  if (pos + 1 >= n) {
    return n;
  }
  const ch = src.charCodeAt(pos + 1);
  if (ch === 120) {
    let end = pos + 2;
    while (end < n && end < pos + 4 && isHexDigit(src.charCodeAt(end))) {
      end++;
    }
    return end;
  }
  if (ch === 117) {
    let end = pos + 2;
    if (end < n && src.charCodeAt(end) === 123) {
      end++;
      while (
        end < n &&
        src.charCodeAt(end) !== 125 &&
        src.charCodeAt(end) !== 10
      ) {
        end++;
      }
      if (end < n && src.charCodeAt(end) === 125) {
        end++;
      }
      return end;
    }
    while (end < n && end < pos + 6 && isHexDigit(src.charCodeAt(end))) {
      end++;
    }
    return end;
  }
  if (ch === 85) {
    let end = pos + 2;
    while (end < n && end < pos + 10 && isHexDigit(src.charCodeAt(end))) {
      end++;
    }
    return end;
  }
  if (ch >= 48 && ch <= 55) {
    let end = pos + 2;
    while (
      end < n &&
      end < pos + 4 &&
      src.charCodeAt(end) >= 48 &&
      src.charCodeAt(end) <= 55
    ) {
      end++;
    }
    return end;
  }
  if (ch >= 0xd800 && ch <= 0xdbff && pos + 2 < n) {
    const lo = src.charCodeAt(pos + 2);
    if (lo >= 0xdc00 && lo <= 0xdfff) {
      return pos + 3;
    }
  }
  return pos + 2;
}

/** Reports whether the next non-horizontal-whitespace char at pos is '('. */
export function hasCallParen(src: string, pos: number): boolean {
  const n = src.length;
  while (pos < n && (src.charCodeAt(pos) === 32 || src.charCodeAt(pos) === 9)) {
    pos++;
  }
  return pos < n && src.charCodeAt(pos) === 40;
}
