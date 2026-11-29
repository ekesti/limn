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
import { TokenKind, WordTable } from "../index.js";
import { onceGrammar } from "./code.js";
import {
  emitCommentEOL,
  isASCIIAlpha,
  isHyphenIdentCont,
  nextCodePointEnd,
  scanQuotedEscaped,
} from "./docs.js";

const LOG_UNITS = ["ms", "us", "ns", "kb", "mb", "gb", "s", "m", "h"];

function isASCIIAlnum(c: number): boolean {
  return isASCIIAlpha(c) || isDigit(c);
}

function isPSVarCont(c: number): boolean {
  return isASCIIAlnum(c) || c === 95 || c === 58;
}

function isPSDashParamBoundary(c: number): boolean {
  return (
    c === 32 ||
    c === 9 ||
    c === 10 ||
    c === 13 ||
    c === 40 ||
    c === 123 ||
    c === 124 ||
    c === 59 ||
    c === 44 ||
    c === 61
  );
}

function scanPSDoubleString(src: string, pos: number, e: Emitter): number {
  const n = src.length;
  let i = pos + 1;
  let seg = pos;
  while (i < n) {
    const ch = src.charCodeAt(i);
    if (ch === 34) {
      i++;
      e.emit(seg, i, TokenKind.String);
      return i;
    }
    if (ch === 96 && i + 1 < n) {
      if (i > seg) e.emit(seg, i, TokenKind.String);
      const escEnd = nextCodePointEnd(src, i + 1);
      e.emit(i, escEnd, TokenKind.Escape);
      i = escEnd;
      seg = i;
      continue;
    }
    if (ch === 36 && i + 1 < n) {
      const next = src.charCodeAt(i + 1);
      if (next === 123) {
        if (i > seg) e.emit(seg, i, TokenKind.String);
        const cur = new Cursor(src, i + 2);
        cur.scanBalanced(123, 125, false);
        e.emit(i, cur.pos, TokenKind.Variable);
        i = cur.pos;
        seg = i;
        continue;
      }
      if (isIdentStart(next)) {
        if (i > seg) e.emit(seg, i, TokenKind.String);
        let end = i + 2;
        while (end < n && isPSVarCont(src.charCodeAt(end))) end++;
        e.emit(i, end, TokenKind.Variable);
        i = end;
        seg = i;
        continue;
      }
    }
    i++;
  }
  if (n > seg) e.emit(seg, n, TokenKind.String);
  return n;
}

function scanPSSingleString(src: string, pos: number, e: Emitter): number {
  const n = src.length;
  let i = pos + 1;
  while (i < n) {
    if (src.charCodeAt(i) === 39) {
      if (i + 1 < n && src.charCodeAt(i + 1) === 39) {
        i += 2;
        continue;
      }
      i++;
      e.emit(pos, i, TokenKind.String);
      return i;
    }
    i++;
  }
  e.emit(pos, n, TokenKind.String);
  return n;
}

function isPSKeepCmdKeyword(w: string): boolean {
  const lw = w.toLowerCase();
  return (
    lw === "else" ||
    lw === "do" ||
    lw === "try" ||
    lw === "finally" ||
    lw === "begin" ||
    lw === "process" ||
    lw === "end"
  );
}

function scanPowerShell(
  src: string,
  psWords: WordTable,
  psOps: WordTable,
  psConsts: WordTable,
  e: Emitter,
): void {
  const n = src.length;
  let i = 0;
  let cmdPos = true;
  let expectIn = false;
  while (i < n && !e.stopped()) {
    const ch = src.charCodeAt(i);
    if (ch === 60 && i + 1 < n && src.charCodeAt(i + 1) === 35) {
      const cur = new Cursor(src, i + 2);
      cur.scanUntil("#>");
      emitCommentWithTodo(src, i, cur.pos, e);
      i = cur.pos;
    } else if (ch === 35) {
      i = emitCommentEOL(src, i, e);
    } else if (ch === 34) {
      i = scanPSDoubleString(src, i, e);
      cmdPos = false;
    } else if (ch === 39) {
      i = scanPSSingleString(src, i, e);
      cmdPos = false;
    } else if (ch === 36) {
      if (i + 1 < n && src.charCodeAt(i + 1) === 123) {
        const cur = new Cursor(src, i + 2);
        cur.scanBalanced(123, 125, false);
        e.emit(i, cur.pos, TokenKind.Variable);
        i = cur.pos;
      } else if (i + 1 < n && isPSVarCont(src.charCodeAt(i + 1))) {
        let end = i + 2;
        while (end < n && isPSVarCont(src.charCodeAt(end))) end++;
        let kind = psConsts.lookupSpan(src, i + 1, end);
        if (kind === TokenKind.Plain) kind = TokenKind.Variable;
        e.emit(i, end, kind);
        i = end;
      } else {
        i++;
      }
      cmdPos = false;
    } else if (
      ch === 45 &&
      (i === 0 || isPSDashParamBoundary(src.charCodeAt(i - 1))) &&
      i + 1 < n &&
      isASCIIAlpha(src.charCodeAt(i + 1))
    ) {
      let end = i + 2;
      while (end < n && isHyphenIdentCont(src.charCodeAt(end))) end++;
      let kind = psOps.lookupSpan(src, i + 1, end);
      if (kind === TokenKind.Plain) kind = TokenKind.Property;
      e.emit(i, end, kind);
      i = end;
      cmdPos = false;
    } else if (
      isIdentStart(ch) &&
      (i === 0 || !isHyphenIdentCont(src.charCodeAt(i - 1)))
    ) {
      let end = i + 1;
      while (end < n && isHyphenIdentCont(src.charCodeAt(end))) end++;
      const w = src.slice(i, end);
      if (cmdPos) {
        if (psWords.lookup(w) === TokenKind.Keyword) {
          e.emit(i, end, TokenKind.Keyword);
          if (w.toLowerCase() === "foreach") {
            cmdPos = false;
            expectIn = true;
          } else if (!isPSKeepCmdKeyword(w)) {
            cmdPos = false;
          }
        } else {
          e.emit(i, end, TokenKind.Func);
          cmdPos = false;
        }
      } else if (expectIn && w.toLowerCase() === "in") {
        e.emit(i, end, TokenKind.Keyword);
        expectIn = false;
      } else if (hasCallParen(src, end)) {
        e.emit(i, end, TokenKind.Func);
      }
      i = end;
    } else if (
      isDigit(ch) &&
      (i === 0 || !isHyphenIdentCont(src.charCodeAt(i - 1)))
    ) {
      const end = scanNumber(src, i);
      e.emit(i, end, TokenKind.Number);
      i = end;
      cmdPos = false;
    } else if (ch === 59 || ch === 123 || ch === 125) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
      cmdPos = true;
      expectIn = false;
    } else if (
      ch === 40 ||
      ch === 41 ||
      ch === 91 ||
      ch === 93 ||
      ch === 46 ||
      ch === 44 ||
      ch === 58
    ) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
      cmdPos = false;
    } else if (ch === 38 || ch === 124) {
      if (i + 1 < n && src.charCodeAt(i + 1) === ch) {
        e.emit(i, i + 2, TokenKind.Operator);
        i += 2;
      } else {
        e.emit(i, i + 1, TokenKind.Operator);
        i++;
      }
      cmdPos = true;
    } else if (ch === 61) {
      if (i + 1 < n && src.charCodeAt(i + 1) === 61) {
        e.emit(i, i + 2, TokenKind.Operator);
        i += 2;
        cmdPos = false;
      } else {
        e.emit(i, i + 1, TokenKind.Operator);
        i++;
        cmdPos = true;
      }
    } else if (
      ch === 43 ||
      ch === 45 ||
      ch === 42 ||
      ch === 47 ||
      ch === 37 ||
      ch === 60 ||
      ch === 62 ||
      ch === 33
    ) {
      e.emit(i, i + 1, TokenKind.Operator);
      i++;
      cmdPos = false;
    } else if (ch === 10) {
      cmdPos = true;
      expectIn = false;
      i++;
    } else {
      i++;
    }
  }
}

function isBatSpace(c: number): boolean {
  return c === 32 || c === 9 || c === 13 || c === 10;
}

function isBatEchoEnd(src: string, pos: number): boolean {
  while (pos < src.length) {
    const b = src.charCodeAt(pos);
    if (b === 32 || b === 9) pos++;
    else break;
  }
  if (pos === src.length) return true;
  const c = src.charCodeAt(pos);
  return c === 10 || c === 13 || c === 38 || c === 124;
}

function scanBat(
  src: string,
  cmdWords: WordTable,
  condWords: WordTable,
  e: Emitter,
): void {
  const n = src.length;
  let i = 0;
  let lineStart = true;
  let cmdPos = true;
  let afterEcho = false;
  let inIf = false;
  let expectIn = false;
  let expectDo = false;
  while (i < n && !e.stopped()) {
    const ch = src.charCodeAt(i);
    if (ch === 10) {
      lineStart = true;
      cmdPos = true;
      afterEcho = false;
      inIf = false;
      expectIn = false;
      expectDo = false;
      i++;
      continue;
    }
    if (ch === 32 || ch === 9 || ch === 13) {
      i++;
      continue;
    }
    if (lineStart && ch === 58) {
      if (i + 1 < n && src.charCodeAt(i + 1) === 58) {
        i = emitCommentEOL(src, i, e);
        lineStart = false;
        cmdPos = false;
        continue;
      }
      if (i + 1 < n && !isBatSpace(src.charCodeAt(i + 1))) {
        let end = i + 2;
        while (end < n && !isBatSpace(src.charCodeAt(end))) end++;
        e.emit(i, end, TokenKind.Section);
        i = end;
        lineStart = false;
        cmdPos = false;
        continue;
      }
    }
    if (
      lineStart &&
      i + 3 <= n &&
      (src.charCodeAt(i) | 32) === 114 &&
      (src.charCodeAt(i + 1) | 32) === 101 &&
      (src.charCodeAt(i + 2) | 32) === 109 &&
      (i + 3 === n || isBatSpace(src.charCodeAt(i + 3)))
    ) {
      i = emitCommentEOL(src, i, e);
      lineStart = false;
      cmdPos = false;
      continue;
    }

    if (ch === 34) {
      let end = i + 1;
      while (
        end < n &&
        src.charCodeAt(end) !== 34 &&
        src.charCodeAt(end) !== 10
      )
        end++;
      if (end < n && src.charCodeAt(end) === 34) end++;
      e.emit(i, end, TokenKind.String);
      i = end;
      cmdPos = false;
      afterEcho = false;
    } else if (ch === 37) {
      if (
        i + 2 < n &&
        src.charCodeAt(i + 1) === 37 &&
        isASCIIAlpha(src.charCodeAt(i + 2))
      ) {
        e.emit(i, i + 3, TokenKind.Variable);
        i += 3;
      } else if (
        i + 2 < n &&
        src.charCodeAt(i + 1) === 126 &&
        isASCIIAlnum(src.charCodeAt(i + 2))
      ) {
        let end = i + 3;
        while (end < n && isASCIIAlnum(src.charCodeAt(end))) end++;
        e.emit(i, end, TokenKind.Variable);
        i = end;
      } else if (
        i + 1 < n &&
        (isDigit(src.charCodeAt(i + 1)) || src.charCodeAt(i + 1) === 42)
      ) {
        e.emit(i, i + 2, TokenKind.Variable);
        i += 2;
      } else if (i + 1 < n && isIdentStart(src.charCodeAt(i + 1))) {
        let end = i + 2;
        while (end < n && isIdentCont(src.charCodeAt(end))) end++;
        if (end < n && src.charCodeAt(end) === 37) {
          end++;
          e.emit(i, end, TokenKind.Variable);
          i = end;
        } else {
          i++;
        }
      } else {
        i++;
      }
      cmdPos = false;
      afterEcho = false;
    } else if (ch === 33 && i + 1 < n && isIdentStart(src.charCodeAt(i + 1))) {
      let end = i + 2;
      while (end < n && isIdentCont(src.charCodeAt(end))) end++;
      if (end < n && src.charCodeAt(end) === 33) {
        end++;
        e.emit(i, end, TokenKind.Variable);
        i = end;
      } else {
        i++;
      }
      cmdPos = false;
      afterEcho = false;
    } else if (isIdentStart(ch)) {
      let end = i + 1;
      while (end < n && isIdentCont(src.charCodeAt(end))) end++;
      const w = src.slice(i, end);
      const lw = w.toLowerCase();
      if (cmdPos) {
        if (cmdWords.lookup(w) === TokenKind.Keyword) {
          e.emit(i, end, TokenKind.Keyword);
          if (lw === "echo") {
            cmdPos = false;
            afterEcho = true;
          } else if (lw === "if") {
            cmdPos = false;
            inIf = true;
          } else if (lw === "for") {
            cmdPos = false;
            expectIn = true;
          } else if (lw === "else" || lw === "call" || lw === "start") {
            cmdPos = true;
          } else {
            cmdPos = false;
          }
        } else {
          e.emit(i, end, TokenKind.Func);
          cmdPos = false;
        }
      } else if (afterEcho) {
        afterEcho = false;
        if ((lw === "on" || lw === "off") && isBatEchoEnd(src, end)) {
          e.emit(i, end, TokenKind.Keyword);
        }
      } else if (inIf && condWords.lookup(w) === TokenKind.Keyword) {
        e.emit(i, end, TokenKind.Keyword);
      } else if (expectIn && lw === "in") {
        e.emit(i, end, TokenKind.Keyword);
        expectIn = false;
        expectDo = true;
      } else if (expectDo && lw === "do") {
        e.emit(i, end, TokenKind.Keyword);
        expectDo = false;
        cmdPos = true;
      }
      i = end;
    } else if (isDigit(ch)) {
      const end = scanNumber(src, i);
      e.emit(i, end, TokenKind.Number);
      i = end;
      cmdPos = false;
      afterEcho = false;
    } else if (ch === 38 || ch === 124) {
      e.emit(i, i + 1, TokenKind.Operator);
      i++;
      cmdPos = true;
      afterEcho = false;
      inIf = false;
      expectIn = false;
      expectDo = false;
    } else if (ch === 64) {
      e.emit(i, i + 1, TokenKind.Operator);
      i++;
      afterEcho = false;
    } else if (ch === 62 || ch === 60 || ch === 61) {
      e.emit(i, i + 1, TokenKind.Operator);
      i++;
      cmdPos = false;
      afterEcho = false;
    } else if (ch === 40) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
      cmdPos = !expectDo;
      inIf = false;
      afterEcho = false;
    } else if (ch === 41) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
      cmdPos = false;
      afterEcho = false;
    } else if (ch === 46 || ch === 44) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
      afterEcho = false;
    } else {
      i++;
      afterEcho = false;
    }
    lineStart = false;
  }
}

function scanAsm(src: string, asmWords: WordTable, e: Emitter): void {
  const n = src.length;
  let i = 0;
  let lineStart = true;
  let expectInstr = true;
  while (i < n && !e.stopped()) {
    const ch = src.charCodeAt(i);
    if (ch === 10) {
      lineStart = true;
      expectInstr = true;
      i++;
      continue;
    }
    if (ch === 32 || ch === 9 || ch === 13) {
      i++;
      continue;
    }
    if (ch === 59) {
      i = emitCommentEOL(src, i, e);
    } else if (ch === 47 && i + 1 < n && src.charCodeAt(i + 1) === 47) {
      i = emitCommentEOL(src, i, e);
    } else if (ch === 47 && i + 1 < n && src.charCodeAt(i + 1) === 42) {
      const cur = new Cursor(src, i + 2);
      cur.scanUntil("*/");
      emitCommentWithTodo(src, i, cur.pos, e);
      i = cur.pos;
      if (i > 0 && src.charCodeAt(i - 1) === 10) {
        lineStart = true;
        expectInstr = true;
      } else {
        lineStart = false;
      }
      continue;
    } else if (ch === 35) {
      if (lineStart || i + 1 >= n || isBatSpace(src.charCodeAt(i + 1))) {
        i = emitCommentEOL(src, i, e);
      } else {
        e.emit(i, i + 1, TokenKind.Operator);
        i++;
      }
    } else if (ch === 34 || ch === 39) {
      i = scanQuotedEscaped(src, i, ch, false, e);
      expectInstr = false;
    } else if (ch === 37) {
      if (i + 1 < n && isASCIIAlnum(src.charCodeAt(i + 1))) {
        let end = i + 2;
        while (end < n && isASCIIAlnum(src.charCodeAt(end))) end++;
        e.emit(i, end, TokenKind.Variable);
        i = end;
      } else {
        i++;
      }
      expectInstr = false;
    } else if (ch === 46) {
      if (i + 1 < n && isIdentStart(src.charCodeAt(i + 1))) {
        let end = i + 2;
        while (
          end < n &&
          (isIdentCont(src.charCodeAt(end)) || src.charCodeAt(end) === 46)
        )
          end++;
        if (end < n && src.charCodeAt(end) === 58) {
          end++;
          e.emit(i, end, TokenKind.Section);
          expectInstr = true;
        } else {
          e.emit(i, end, TokenKind.Keyword);
          expectInstr = false;
        }
        i = end;
      } else {
        e.emit(i, i + 1, TokenKind.Punctuation);
        i++;
        expectInstr = false;
      }
    } else if (isIdentStart(ch)) {
      let end = i + 1;
      while (end < n && isIdentCont(src.charCodeAt(end))) end++;
      if (end < n && src.charCodeAt(end) === 58) {
        end++;
        e.emit(i, end, TokenKind.Section);
        expectInstr = true;
      } else {
        const kind = asmWords.lookupSpan(src, i, end);
        if (expectInstr) {
          if (kind === TokenKind.Keyword || kind === TokenKind.Variable) {
            e.emit(i, end, kind);
          }
          expectInstr = false;
        } else if (kind === TokenKind.Variable) {
          e.emit(i, end, kind);
        }
      }
      i = end;
    } else if (isDigit(ch)) {
      const end = scanNumber(src, i);
      e.emit(i, end, TokenKind.Number);
      i = end;
    } else if (ch === 36) {
      if (i + 1 < n && isDigit(src.charCodeAt(i + 1))) {
        const end = scanNumber(src, i + 1);
        e.emit(i, end, TokenKind.Number);
        i = end;
      } else if (i + 1 < n && isHexDigit(src.charCodeAt(i + 1))) {
        let end = i + 2;
        while (end < n && isHexDigit(src.charCodeAt(end))) end++;
        e.emit(i, end, TokenKind.Number);
        i = end;
      } else {
        e.emit(i, i + 1, TokenKind.Operator);
        i++;
      }
    } else if (
      ch === 40 ||
      ch === 41 ||
      ch === 91 ||
      ch === 93 ||
      ch === 44 ||
      ch === 58
    ) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
    } else if (ch === 43 || ch === 45 || ch === 42 || ch === 47) {
      e.emit(i, i + 1, TokenKind.Operator);
      i++;
    } else {
      i++;
    }
    lineStart = false;
  }
}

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
  if (end < n && (isDigit(src.charCodeAt(end)) || src.charCodeAt(end) === 58))
    return 0;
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
          isBatSpace(c) ||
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
      i = scanQuotedEscaped(src, i, ch, false, e);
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
            (end + u.length >= n ||
              !isIdentCont(src.charCodeAt(end + u.length)))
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

/** Returns the PowerShell grammar. */
export const powershell: () => Grammar = /*@__PURE__*/ onceGrammar(() => {
  const psWords = new WordTable(true, {
    kind: TokenKind.Keyword,
    words:
      "begin break catch class continue data do dynamicparam else elseif end enum exit filter finally for foreach from function if in param process return switch throw trap try until using while",
  });
  const psOps = new WordTable(true, {
    kind: TokenKind.Operator,
    words:
      "eq ne gt lt ge le like notlike match notmatch contains notcontains in notin and or not xor band bor bxor bnot is isnot as f replace split join shl shr",
  });
  const psConsts = new WordTable(true, {
    kind: TokenKind.Constant,
    words: "true false null",
  });
  return new Grammar(
    "powershell",
    (src, e) => scanPowerShell(src, psWords, psOps, psConsts, e),
    "ps1",
    "pwsh",
  );
});

/** Returns the Windows batch script grammar. */
export const bat: () => Grammar = /*@__PURE__*/ onceGrammar(() => {
  const cmdWords = new WordTable(true, {
    kind: TokenKind.Keyword,
    words:
      "echo if for else call start set setlocal endlocal goto exit shift rem",
  });
  const condWords = new WordTable(true, {
    kind: TokenKind.Keyword,
    words: "not exist defined errorlevel equ neq lss leq gtr geq",
  });
  return new Grammar(
    "bat",
    (src, e) => scanBat(src, cmdWords, condWords, e),
    "cmd",
    "batch",
  );
});

/** Returns the Assembly grammar (x86-64, ARM64, RISC-V). */
export const asm: () => Grammar = /*@__PURE__*/ onceGrammar(() => {
  const asmWords = new WordTable(
    true,
    {
      kind: TokenKind.Keyword,
      words:
        "mov movq movl movw movb movzx movsx movabs lea leaq push pushq pop popq add addq addl sub subq subl mul imul div idiv inc dec neg and or xor not shl shr sar sal rol ror cmp cmpq cmpl test jmp je jne jz jnz jg jge jl jle ja jae jb jbe call callq ret retq nop syscall sysenter int hlt ldr str stp ldp adrp adr b bl br blr cbz cbnz beq bne bgt blt svc addi ld sd lw sw jal jalr ecall section segment global extern bits db dw dd dq dt resb resw resd resq equ times",
    },
    {
      kind: TokenKind.Variable,
      words:
        "rax rbx rcx rdx rsi rdi rbp rsp r8 r9 r10 r11 r12 r13 r14 r15 rip eax ebx ecx edx esi edi ebp esp eip ax bx cx dx si di bp sp al bl cl dl ah bh ch dh xmm0 xmm1 xmm2 xmm3 xmm4 xmm5 xmm6 xmm7 x0 x1 x2 x3 x4 x5 x6 x7 x8 x9 x10 x11 x12 x13 x14 x15 x16 x17 x18 x19 x20 x21 x22 x23 x24 x25 x26 x27 x28 x29 x30 w0 w1 w2 w3 w4 w5 w6 w7 lr pc fp zero ra gp tp t0 t1 t2 t3 t4 t5 t6 s0 s1 s2 s3 s4 s5 s6 s7 a0 a1 a2 a3 a4 a5 a6 a7",
    },
  );
  return new Grammar(
    "asm",
    (src, e) => scanAsm(src, asmWords, e),
    "s",
    "nasm",
    "assembly",
  );
});

/** Returns the structured/plain log grammar. */
export const log: () => Grammar = /*@__PURE__*/ onceGrammar(() => {
  const logWords = new WordTable(
    true,
    {
      kind: TokenKind.Error,
      words: "error err fatal panic crit critical alert emerg fail failed",
    },
    {
      kind: TokenKind.Constant,
      words: "warn warning deprecated true false null nil",
    },
    { kind: TokenKind.Inserted, words: "info ok success passed" },
    { kind: TokenKind.Comment, words: "debug trace verbose" },
  );
  return new Grammar("log", (src, e) => scanLog(src, logWords, e), "logs");
});
