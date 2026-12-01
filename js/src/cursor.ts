import type { Emitter } from "./engine.js";
import { TokenKind } from "./token.js";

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

/** Emits comment span [start, end) highlighting standalone TODO/FIXME/BUG/XXX/HACK markers as Error. */
export function emitCommentWithTodo(
  src: string,
  start: number,
  end: number,
  e: Emitter,
): void {
  if (start >= end) {
    return;
  }
  let cur = start;
  for (let i = start; i < end; i++) {
    const ch = src.charCodeAt(i);
    if (ch < 66 || ch > 88) {
      continue;
    }
    if (i > start && isIdentCont(src.charCodeAt(i - 1))) {
      continue;
    }
    let kwLen = 0;
    if (ch === 84 && i + 4 <= end && src.startsWith("TODO", i)) {
      kwLen = 4;
    } else if (ch === 70 && i + 5 <= end && src.startsWith("FIXME", i)) {
      kwLen = 5;
    } else if (ch === 66 && i + 3 <= end && src.startsWith("BUG", i)) {
      kwLen = 3;
    } else if (ch === 88 && i + 3 <= end && src.startsWith("XXX", i)) {
      kwLen = 3;
    } else if (ch === 72 && i + 4 <= end && src.startsWith("HACK", i)) {
      kwLen = 4;
    }
    if (kwLen === 0) {
      continue;
    }
    const after = i + kwLen;
    if (after < end && isIdentCont(src.charCodeAt(after))) {
      continue;
    }
    if (i > cur) {
      e.emit(cur, i, TokenKind.Comment);
    }
    e.emit(i, after, TokenKind.Error);
    cur = after;
    i = after - 1;
  }
  if (cur < end) {
    e.emit(cur, end, TokenKind.Comment);
  }
}

function scanNumSuffix(src: string, pos: number): number {
  const n = src.length;
  if (pos < n) {
    const ch = src.charCodeAt(pos);
    if (
      (ch === 105 || ch === 117) &&
      pos + 5 <= n &&
      src.charCodeAt(pos + 1) === 115 &&
      src.charCodeAt(pos + 2) === 105 &&
      src.charCodeAt(pos + 3) === 122 &&
      src.charCodeAt(pos + 4) === 101 &&
      (pos + 5 === n || !isIdentCont(src.charCodeAt(pos + 5)))
    ) {
      return pos + 5;
    }
    if (
      (ch === 106 || ch === 74 || ch === 104) &&
      (pos + 1 === n || !isIdentCont(src.charCodeAt(pos + 1)))
    ) {
      return pos + 1;
    }
    if (
      ch === 110 ||
      ch === 105 ||
      ch === 117 ||
      ch === 102 ||
      ch === 108 ||
      ch === 76
    ) {
      pos++;
      while (pos < n && isDigit(src.charCodeAt(pos))) {
        pos++;
      }
    }
  }
  return pos;
}

/** Scans a numeric literal (decimal, 0x/0b/0o, leading-dot float, exponent, suffix). */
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
      return scanNumSuffix(src, i);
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
      return scanNumSuffix(src, i);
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
      return scanNumSuffix(src, i);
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

  return scanNumSuffix(src, i);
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
