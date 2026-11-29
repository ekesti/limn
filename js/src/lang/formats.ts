import {
  isDigit,
  isHexDigit,
  isIdentCont,
  isIdentStart,
  scanNumber,
} from "../cursor.js";
import { type Emitter, Grammar } from "../engine.js";
import { TokenKind } from "../token.js";
import { WordTable } from "../wordtable.js";
import { onceGrammar } from "./code.js";
import { isASCIIAlpha, scanStringDelim } from "./shared.js";
import {
  LOG_COMMENTS,
  LOG_CONSTS,
  LOG_ERRORS,
  LOG_INSERTS,
} from "./specs_gen.js";

const LOG_UNITS = ["ms", "us", "ns", "kb", "mb", "gb", "s", "m", "h"];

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

function scanDelimitedEnd(
  src: string,
  start: number,
  open: number,
  close: number,
): number {
  const n = src.length;
  let j = start + 1;
  while (j < n) {
    const c = src.charCodeAt(j);
    if (c === close || c === 10 || c === open) break;
    j++;
  }
  return j > start + 1 && j < n && src.charCodeAt(j) === close ? j + 1 : 0;
}

function regexEscapeEnd(src: string, i: number): number {
  const n = src.length;
  const next = src.charCodeAt(i + 1);
  if ((next === 112 || next === 80) && i + 2 < n && src.charCodeAt(i + 2) === 123) {
    const end = scanDelimitedEnd(src, i + 2, 123, 125);
    if (end > 0) return end;
  } else if (next === 107 && i + 2 < n && src.charCodeAt(i + 2) === 60) {
    const end = scanDelimitedEnd(src, i + 2, 60, 62);
    if (end > 0) return end;
  } else if (next === 117) {
    if (i + 2 < n && src.charCodeAt(i + 2) === 123) {
      let j = i + 3;
      while (j < n && isHexDigit(src.charCodeAt(j))) j++;
      if (j > i + 3 && j < n && src.charCodeAt(j) === 125) return j + 1;
    }
    if (
      i + 5 < n &&
      isHexDigit(src.charCodeAt(i + 2)) &&
      isHexDigit(src.charCodeAt(i + 3)) &&
      isHexDigit(src.charCodeAt(i + 4)) &&
      isHexDigit(src.charCodeAt(i + 5))
    ) {
      return i + 6;
    }
  } else if (
    next === 120 &&
    i + 3 < n &&
    isHexDigit(src.charCodeAt(i + 2)) &&
    isHexDigit(src.charCodeAt(i + 3))
  ) {
    return i + 4;
  } else if (next === 99 && i + 2 < n && isASCIIAlpha(src.charCodeAt(i + 2))) {
    return i + 3;
  }
  return skipUTF16Char(src, i + 1);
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
      if (i + 1 < n) {
        const end = regexEscapeEnd(src, i);
        e.emit(i, end, TokenKind.Escape);
        i = end;
      } else {
        i++;
      }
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
  flags: string,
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
      while (end < n && flags.includes(src[end])) end++;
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

function isTwoDigits(src: string, pos: number): boolean {
  return (
    pos + 2 <= src.length &&
    isDigit(src.charCodeAt(pos)) &&
    isDigit(src.charCodeAt(pos + 1))
  );
}

function matchLogTime(src: string, pos: number): number {
  const n = src.length;
  if (
    pos + 8 > n ||
    !isTwoDigits(src, pos) ||
    src.charCodeAt(pos + 2) !== 58 ||
    !isTwoDigits(src, pos + 3) ||
    src.charCodeAt(pos + 5) !== 58 ||
    !isTwoDigits(src, pos + 6)
  ) {
    return 0;
  }
  let end = pos + 8;
  if (end < n && (isDigit(src.charCodeAt(end)) || src.charCodeAt(end) === 58)) {
    return 0;
  }
  if (
    end + 1 < n &&
    src.charCodeAt(end) === 46 &&
    isDigit(src.charCodeAt(end + 1))
  ) {
    end += 2;
    while (end < n && isDigit(src.charCodeAt(end))) end++;
  }
  return end;
}

function matchLogTimestamp(src: string, pos: number): number {
  if (pos > 0 && isDigit(src.charCodeAt(pos - 1))) return 0;
  const n = src.length;
  if (
    pos + 10 <= n &&
    isTwoDigits(src, pos) &&
    isTwoDigits(src, pos + 2) &&
    src.charCodeAt(pos + 4) === 45 &&
    isTwoDigits(src, pos + 5) &&
    src.charCodeAt(pos + 7) === 45 &&
    isTwoDigits(src, pos + 8) &&
    (pos + 10 === n ||
      (src.charCodeAt(pos + 10) !== 45 && !isDigit(src.charCodeAt(pos + 10))))
  ) {
    let end = pos + 10;
    if (
      end + 9 <= n &&
      (src.charCodeAt(end) === 84 || src.charCodeAt(end) === 32)
    ) {
      const tEnd = matchLogTime(src, end + 1);
      if (tEnd > 0) {
        end = tEnd;
        if (end < n && src.charCodeAt(end) === 90) {
          end++;
        } else if (
          end + 6 <= n &&
          (src.charCodeAt(end) === 43 || src.charCodeAt(end) === 45) &&
          isTwoDigits(src, end + 1) &&
          src.charCodeAt(end + 3) === 58 &&
          isTwoDigits(src, end + 4)
        ) {
          end += 6;
        }
      }
    }
    return end;
  }
  return matchLogTime(src, pos);
}

function isLogIdentCont(c: number): boolean {
  return isIdentCont(c) || c === 46 || c === 45;
}

function scanLog(src: string, logWords: WordTable, e: Emitter): void {
  const n = src.length;
  let i = 0;
  while (i < n && !e.stopped()) {
    const ch = src.charCodeAt(i);
    if (
      ch === 104 &&
      (src.startsWith("http://", i) || src.startsWith("https://", i))
    ) {
      let end = i;
      while (end < n) {
        const c = src.charCodeAt(end);
        if (
          c === 32 ||
          c === 9 ||
          c === 10 ||
          c === 13 ||
          c === 34 ||
          c === 39 ||
          c === 60 ||
          c === 62 ||
          c === 41 ||
          c === 93 ||
          c === 125 ||
          c === 44
        ) {
          break;
        }
        end++;
      }
      e.emit(i, end, TokenKind.String);
      i = end;
    } else if (ch === 34 || ch === 39) {
      i = scanStringDelim(src, i, i + 1, src[i]!, false, false, true, e);
    } else if (isDigit(ch)) {
      const tsEnd = matchLogTimestamp(src, i);
      if (tsEnd > 0) {
        e.emit(i, tsEnd, TokenKind.Comment);
        i = tsEnd;
        continue;
      }
      if (
        i + 1 < n &&
        (src.charCodeAt(i + 1) === 120 || src.charCodeAt(i + 1) === 88)
      ) {
        const end = scanNumber(src, i);
        e.emit(i, end, TokenKind.Number);
        i = end;
        continue;
      }
      let end = i + 1;
      while (end < n) {
        const b = src.charCodeAt(end);
        if (isDigit(b) || b === 46 || b === 58) end++;
        else break;
      }
      while (
        end > i &&
        (src.charCodeAt(end - 1) === 46 || src.charCodeAt(end - 1) === 58)
      ) {
        end--;
      }
      if (end < n && src.charCodeAt(end) === 37) {
        end++;
      } else {
        for (const u of LOG_UNITS) {
          if (
            src.startsWith(u, end) &&
            (end + u.length >= n || !isIdentCont(src.charCodeAt(end + u.length)))
          ) {
            end += u.length;
            break;
          }
        }
      }
      e.emit(i, end, TokenKind.Number);
      i = end;
    } else if (isIdentStart(ch)) {
      let end = i + 1;
      while (end < n && isLogIdentCont(src.charCodeAt(end))) end++;
      if (end >= n || src.charCodeAt(end) !== 61) {
        while (
          end > i + 1 &&
          (src.charCodeAt(end - 1) === 46 || src.charCodeAt(end - 1) === 45)
        ) {
          end--;
        }
      }
      if (end < n && src.charCodeAt(end) === 61) {
        e.emit(i, end, TokenKind.Property);
      } else {
        const kind = logWords.lookupSpan(src, i, end);
        if (kind !== TokenKind.Plain) e.emit(i, end, kind);
      }
      i = end;
    } else if (
      ch === 91 ||
      ch === 93 ||
      ch === 40 ||
      ch === 41 ||
      ch === 123 ||
      ch === 125 ||
      ch === 44 ||
      ch === 59 ||
      ch === 58
    ) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
    } else if (ch === 61 || ch === 45 || ch === 62) {
      e.emit(i, i + 1, TokenKind.Operator);
      i++;
    } else {
      i++;
    }
  }
}

/** Returns the structured/plain log grammar. */
export const log: () => Grammar = /*@__PURE__*/ onceGrammar(() => {
  const logWords = new WordTable(
    true,
    { kind: TokenKind.Error, words: LOG_ERRORS },
    { kind: TokenKind.Constant, words: LOG_CONSTS },
    { kind: TokenKind.Inserted, words: LOG_INSERTS },
    { kind: TokenKind.Comment, words: LOG_COMMENTS },
  );
  return new Grammar("log", (src, e) => scanLog(src, logWords, e), "logs");
});
