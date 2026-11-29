import { isDigit, isHexDigit, isIdentCont, isIdentStart } from "../cursor.js";
import { type Emitter, Grammar } from "../engine.js";
import { TokenKind } from "../token.js";
import { onceGrammar } from "./code.js";

function scanDiff(src: string, e: Emitter): void {
  const n = src.length;
  let pos = 0;
  while (pos < n && !e.stopped()) {
    const nl = src.indexOf("\n", pos);
    const end = nl >= 0 ? nl : n;
    if (
      src.startsWith("diff ", pos) ||
      src.startsWith("index ", pos) ||
      src.startsWith("--- ", pos) ||
      src.startsWith("+++ ", pos)
    ) {
      e.emit(pos, end, TokenKind.Section);
    } else if (src.startsWith("@@ ", pos)) {
      const at = src.indexOf(" @@", pos + 3);
      if (at >= 0 && at + 3 <= end) {
        const markerEnd = at + 3;
        e.emit(pos, markerEnd, TokenKind.Keyword);
        if (markerEnd < end) e.emit(markerEnd, end, TokenKind.Comment);
      } else {
        e.emit(pos, end, TokenKind.Keyword);
      }
    } else if (pos < end && src.charCodeAt(pos) === 43) {
      e.emit(pos, end, TokenKind.Inserted);
    } else if (pos < end && src.charCodeAt(pos) === 45) {
      e.emit(pos, end, TokenKind.Deleted);
    }
    if (nl < 0) break;
    pos = end + 1;
  }
}

function scanHTTP(src: string, e: Emitter): void {
  const n = src.length;
  let pos = 0;
  let firstLine = true;
  while (pos < n && !e.stopped()) {
    const nl = src.indexOf("\n", pos);
    const end = nl >= 0 ? nl : n;
    const lineEmpty =
      end === pos || (end === pos + 1 && src.charCodeAt(pos) === 13);
    if (lineEmpty && !firstLine) {
      if (nl >= 0 && end + 1 < n) {
        const bodyStart = end + 1;
        const trimmed = src.slice(bodyStart).trim();
        if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
          e.embed(src, bodyStart, n, e.lookup("json"), TokenKind.Plain);
        } else if (
          trimmed.startsWith("<!DOCTYPE") ||
          trimmed.startsWith("<html")
        ) {
          e.embed(src, bodyStart, n, e.lookup("html"), TokenKind.Plain);
        } else if (trimmed.startsWith("<")) {
          e.embed(src, bodyStart, n, e.lookup("xml"), TokenKind.Plain);
        }
      }
      return;
    }
    if (firstLine) {
      firstLine = false;
      const sp = src.indexOf(" ", pos);
      if (sp > pos && sp < end) {
        e.emit(pos, sp, TokenKind.Keyword);
        const rest = sp + 1;
        const sp2 = src.indexOf(" ", rest);
        if (sp2 > rest && sp2 < end) {
          e.emit(rest, sp2, TokenKind.String);
          e.emit(sp2 + 1, end, TokenKind.Constant);
        } else if (rest < end) {
          e.emit(rest, end, TokenKind.String);
        }
      }
    } else {
      const colon = src.indexOf(":", pos);
      if (colon > pos && colon < end) {
        e.emit(pos, colon, TokenKind.Property);
        e.emit(colon, colon + 1, TokenKind.Operator);
        let v = colon + 1;
        while (v < end && (src.charCodeAt(v) === 32 || src.charCodeAt(v) === 9))
          v++;
        if (v < end) e.emit(v, end, TokenKind.String);
      }
    }
    if (nl < 0) break;
    pos = end + 1;
  }
}

function isASCIIAlpha(c: number): boolean {
  return (c >= 97 && c <= 122) || (c >= 65 && c <= 90);
}

function skipUTF16Char(src: string, pos: number): number {
  const c = src.charCodeAt(pos);
  if (
    c >= 0xd800 &&
    c <= 0xdbff &&
    pos + 1 < src.length &&
    src.charCodeAt(pos + 1) >= 0xdc00 &&
    src.charCodeAt(pos + 1) <= 0xdfff
  ) {
    return pos + 2;
  }
  return pos + 1;
}

function scanRegexEscape(src: string, i: number, e: Emitter): number {
  const n = src.length;
  if (i + 1 >= n) return i + 1;
  const next = src.charCodeAt(i + 1);
  if ((next === 112 || next === 80) && i + 2 < n && src.charCodeAt(i + 2) === 123) {
    let j = i + 3;
    while (j < n) {
      const c = src.charCodeAt(j);
      if (c === 125 || c === 10 || c === 123) break;
      j++;
    }
    if (j > i + 3 && j < n && src.charCodeAt(j) === 125) {
      e.emit(i, j + 1, TokenKind.Escape);
      return j + 1;
    }
  } else if (next === 107 && i + 2 < n && src.charCodeAt(i + 2) === 60) {
    let j = i + 3;
    while (j < n) {
      const c = src.charCodeAt(j);
      if (c === 62 || c === 10 || c === 60) break;
      j++;
    }
    if (j > i + 3 && j < n && src.charCodeAt(j) === 62) {
      e.emit(i, j + 1, TokenKind.Escape);
      return j + 1;
    }
  } else if (next === 117) {
    if (i + 2 < n && src.charCodeAt(i + 2) === 123) {
      let j = i + 3;
      while (j < n && isHexDigit(src.charCodeAt(j))) j++;
      if (j > i + 3 && j < n && src.charCodeAt(j) === 125) {
        e.emit(i, j + 1, TokenKind.Escape);
        return j + 1;
      }
    }
    if (
      i + 5 < n &&
      isHexDigit(src.charCodeAt(i + 2)) &&
      isHexDigit(src.charCodeAt(i + 3)) &&
      isHexDigit(src.charCodeAt(i + 4)) &&
      isHexDigit(src.charCodeAt(i + 5))
    ) {
      e.emit(i, i + 6, TokenKind.Escape);
      return i + 6;
    }
  } else if (
    next === 120 &&
    i + 3 < n &&
    isHexDigit(src.charCodeAt(i + 2)) &&
    isHexDigit(src.charCodeAt(i + 3))
  ) {
    e.emit(i, i + 4, TokenKind.Escape);
    return i + 4;
  } else if (next === 99 && i + 2 < n && isASCIIAlpha(src.charCodeAt(i + 2))) {
    e.emit(i, i + 3, TokenKind.Escape);
    return i + 3;
  }
  const end = skipUTF16Char(src, i + 1);
  e.emit(i, end, TokenKind.Escape);
  return end;
}

function scanRegexGroupIntro(src: string, i: number, e: Emitter): number {
  const n = src.length;
  if (i >= n || src.charCodeAt(i) !== 63) return i;
  if (
    i + 2 < n &&
    src.charCodeAt(i + 1) === 60 &&
    (src.charCodeAt(i + 2) === 61 || src.charCodeAt(i + 2) === 33)
  ) {
    e.emit(i, i + 3, TokenKind.Operator);
    return i + 3;
  }
  let nameStart = -1;
  if (i + 1 < n && src.charCodeAt(i + 1) === 60) {
    nameStart = i + 2;
  } else if (
    i + 2 < n &&
    src.charCodeAt(i + 1) === 80 &&
    src.charCodeAt(i + 2) === 60
  ) {
    nameStart = i + 3;
  }
  if (nameStart >= 0 && nameStart < n && isIdentStart(src.charCodeAt(nameStart))) {
    let nameEnd = nameStart + 1;
    while (nameEnd < n && isIdentCont(src.charCodeAt(nameEnd))) nameEnd++;
    if (nameEnd < n && src.charCodeAt(nameEnd) === 62) {
      e.emit(i, nameStart, TokenKind.Operator);
      e.emit(nameStart, nameEnd, TokenKind.Variable);
      e.emit(nameEnd, nameEnd + 1, TokenKind.Operator);
      return nameEnd + 1;
    }
  }
  if (i + 1 < n) {
    const c1 = src.charCodeAt(i + 1);
    if (c1 === 58 || c1 === 61 || c1 === 33 || c1 === 62) {
      e.emit(i, i + 2, TokenKind.Operator);
      return i + 2;
    }
  }
  let j = i + 1;
  while (j < n && (isASCIIAlpha(src.charCodeAt(j)) || src.charCodeAt(j) === 45)) {
    j++;
  }
  if (
    j > i + 1 &&
    j < n &&
    (src.charCodeAt(j) === 58 || src.charCodeAt(j) === 41)
  ) {
    e.emit(i, i + 1, TokenKind.Operator);
    e.emit(i + 1, j, TokenKind.Keyword);
    if (src.charCodeAt(j) === 58) {
      e.emit(j, j + 1, TokenKind.Operator);
      return j + 1;
    }
    return j;
  }
  return i;
}

function scanRegex(src: string, e: Emitter): void {
  const n = src.length;
  let i = 0;
  while (i < n && !e.stopped()) {
    const ch = src.charCodeAt(i);
    if (ch === 92) {
      i = scanRegexEscape(src, i, e);
    } else if (ch === 91) {
      const s = i;
      i++;
      if (i < n && src.charCodeAt(i) === 94) i++;
      if (i < n && src.charCodeAt(i) === 93) i++;
      while (i < n && src.charCodeAt(i) !== 93) {
        if (src.charCodeAt(i) === 92 && i + 1 < n) {
          i = skipUTF16Char(src, i + 1);
          continue;
        }
        i++;
      }
      if (i < n && src.charCodeAt(i) === 93) i++;
      e.emit(s, i, TokenKind.Type);
    } else if (ch === 40) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i = scanRegexGroupIntro(src, i + 1, e);
    } else if (ch === 41 || ch === 124) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
    } else if (ch === 42 || ch === 43 || ch === 63 || ch === 94 || ch === 36) {
      e.emit(i, i + 1, TokenKind.Operator);
      i++;
    } else if (ch === 123) {
      const s = i;
      i++;
      let hasDigit = false;
      while (i < n && (isDigit(src.charCodeAt(i)) || src.charCodeAt(i) === 44)) {
        if (isDigit(src.charCodeAt(i))) hasDigit = true;
        i++;
      }
      if (hasDigit && i < n && src.charCodeAt(i) === 125) {
        e.emit(s, i + 1, TokenKind.Operator);
        i++;
      }
    } else {
      i++;
    }
  }
}

export function trySlashRegex(
  src: string,
  pos: number,
  allowDoubleSlash: boolean,
  isFlag: (ch: number) => boolean,
  e: Emitter,
): number {
  const n = src.length;
  let i = pos + 1;
  if (i >= n) return 0;
  const first = src.charCodeAt(i);
  if (first === 10) return 0;
  if (!allowDoubleSlash && (first === 47 || first === 42)) return 0;
  let inClass = false;
  while (i < n) {
    const ch = src.charCodeAt(i);
    if (ch === 10) return 0;
    if (ch === 92) {
      if (i + 1 >= n) return 0;
      i = skipUTF16Char(src, i + 1);
      continue;
    }
    if (ch === 91) {
      inClass = true;
      i++;
      continue;
    }
    if (ch === 93) {
      inClass = false;
      i++;
      continue;
    }
    if (ch === 47 && !inClass) {
      const closeSlash = i;
      let end = closeSlash + 1;
      while (end < n && isFlag(src.charCodeAt(end))) end++;
      e.emit(pos, pos + 1, TokenKind.Punctuation);
      if (closeSlash > pos + 1) {
        e.embed(
          src,
          pos + 1,
          closeSlash,
          e.lookup("regex") ?? regex(),
          TokenKind.String,
        );
      }
      e.emit(closeSlash, closeSlash + 1, TokenKind.Punctuation);
      if (end > closeSlash + 1) {
        e.emit(closeSlash + 1, end, TokenKind.Keyword);
      }
      return end;
    }
    i++;
  }
  return 0;
}

/** Returns the unified diff / patch grammar. */
export const diff: () => Grammar = /*@__PURE__*/ onceGrammar(
  () => new Grammar("diff", scanDiff, "patch"),
);

/** Returns the HTTP request/response grammar (with JSON/XML/HTML body embedding). */
export const http: () => Grammar = /*@__PURE__*/ onceGrammar(
  () => new Grammar("http", scanHTTP),
);

/** Returns the regular expression grammar. */
export const regex: () => Grammar = /*@__PURE__*/ onceGrammar(
  () => new Grammar("regex", scanRegex, "regexp"),
);

/** Returns the plain-text fallback grammar. */
export const plain: () => Grammar = /*@__PURE__*/ onceGrammar(
  () => new Grammar("plain", () => {}, "text", "txt"),
);
