import type { Emitter } from "./engine.js";
import { TokenKind } from "./token.js";

/** Reports whether UTF-16 code unit c can start an ASCII or non-ASCII identifier. */
export function isIdentStart(c: number): boolean {
  return (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95 || c >= 0x80;
}

/** Reports whether UTF-16 code unit c can continue an ASCII or non-ASCII identifier. */
export function isIdentCont(c: number): boolean {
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

/** Reports whether code unit c is an ASCII hexadecimal digit. */
export function isHexDigit(c: number): boolean {
  return (c >= 48 && c <= 57) || (c >= 97 && c <= 102) || (c >= 65 && c <= 70);
}

/** Scanner cursor over a source string. */
export class Cursor {
  readonly src: string;
  pos: number;

  constructor(src: string, pos = 0) {
    this.src = src;
    this.pos = pos;
  }

  eof(): boolean {
    return this.pos >= this.src.length;
  }

  peek(): number {
    if (this.pos >= this.src.length) {
      return 0;
    }
    return this.src.charCodeAt(this.pos);
  }

  hasPrefix(prefix: string): boolean {
    return this.src.startsWith(prefix, this.pos);
  }

  skipWhitespace(): void {
    const s = this.src;
    const n = s.length;
    while (this.pos < n) {
      const ch = s.charCodeAt(this.pos);
      if (ch === 32 || ch === 9 || ch === 10 || ch === 13) {
        this.pos++;
      } else {
        return;
      }
    }
  }

  scanUntil(delim: string): boolean {
    if (this.pos >= this.src.length) {
      return false;
    }
    const idx = this.src.indexOf(delim, this.pos);
    if (idx >= 0) {
      this.pos = idx + delim.length;
      return true;
    }
    this.pos = this.src.length;
    return false;
  }

  scanUntilByte(code: number): boolean {
    const s = this.src;
    const n = s.length;
    for (let i = this.pos; i < n; i++) {
      if (s.charCodeAt(i) === code) {
        this.pos = i + 1;
        return true;
      }
    }
    this.pos = n;
    return false;
  }

  scanQuoted(quoteCode: number, multiline: boolean, raw: boolean): void {
    const s = this.src;
    const n = s.length;
    if (this.pos >= n || s.charCodeAt(this.pos) !== quoteCode) {
      return;
    }
    this.pos++;
    if (raw && multiline) {
      this.scanUntilByte(quoteCode);
      return;
    }
    while (this.pos < n) {
      const ch = s.charCodeAt(this.pos);
      if (ch === quoteCode) {
        this.pos++;
        return;
      }
      if (ch === 10 && !multiline) {
        return;
      }
      if (ch === 92 && !raw) {
        this.pos++;
        if (this.pos < n) {
          if (s.charCodeAt(this.pos) === 10 && !multiline) {
            return;
          }
          this.pos++;
        }
        continue;
      }
      this.pos++;
    }
  }

  scanBalanced(
    openCode: number,
    closeCode: number,
    handleQuotes: boolean,
  ): boolean {
    const s = this.src;
    const n = s.length;
    let depth = 1;
    while (this.pos < n && depth > 0) {
      const ch = s.charCodeAt(this.pos);
      if (ch === openCode) {
        depth++;
        this.pos++;
      } else if (ch === closeCode) {
        depth--;
        this.pos++;
        if (depth === 0) {
          return true;
        }
      } else if (handleQuotes && (ch === 34 || ch === 39 || ch === 96)) {
        this.scanQuoted(ch, ch === 96, ch === 96);
      } else {
        this.pos++;
      }
    }
    return depth === 0;
  }

  scanNestedComment(open: string, close: string): void {
    const s = this.src;
    const n = s.length;
    let depth = 1;
    while (this.pos < n && depth > 0) {
      const closeIdx = s.indexOf(close, this.pos);
      if (closeIdx < 0) {
        this.pos = n;
        return;
      }
      const openIdx = s.indexOf(open, this.pos);
      if (openIdx >= 0 && openIdx < closeIdx) {
        depth++;
        this.pos = openIdx + open.length;
        continue;
      }
      depth--;
      this.pos = closeIdx + close.length;
    }
  }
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
