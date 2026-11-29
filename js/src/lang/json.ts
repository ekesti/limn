import { Cursor, isIdentCont, isIdentStart } from "../cursor.js";
import { type Emitter, Grammar } from "../engine.js";
import { TokenKind } from "../token.js";
import { onceGrammar } from "./code.js";

function isHexOrNumByte(c: number): boolean {
  return (
    (c >= 48 && c <= 57) ||
    (c >= 97 && c <= 102) ||
    (c >= 65 && c <= 70) ||
    c === 46 ||
    c === 120 ||
    c === 88 ||
    c === 43 ||
    c === 45 ||
    c === 95
  );
}

function scanJSONString(
  src: string,
  start: number,
  quote: number,
  expectKey: boolean,
  e: Emitter,
): number {
  const n = src.length;
  let end = start + 1;
  let hasEscape = false;
  while (end < n) {
    const c = src.charCodeAt(end);
    if (c === 92) {
      hasEscape = true;
      end += 2;
      continue;
    }
    if (c === quote) {
      end++;
      break;
    }
    if (c === 10) {
      break;
    }
    end++;
  }
  if (end > n) end = n;

  let k = end;
  while (k < n && (src.charCodeAt(k) === 32 || src.charCodeAt(k) === 9)) k++;
  const kind =
    expectKey || (k < n && src.charCodeAt(k) === 58)
      ? TokenKind.Property
      : TokenKind.String;

  if (!hasEscape) {
    e.emit(start, end, kind);
    return end;
  }

  let seg = start;
  let j = start + 1;
  while (j < end - 1 || (j < end && src.charCodeAt(end - 1) !== quote)) {
    if (src.charCodeAt(j) === 92) {
      if (j > seg) e.emit(seg, j, kind);
      let escEnd = j + 2;
      if (j + 1 < end && src.charCodeAt(j + 1) === 117) {
        escEnd = Math.min(j + 6, end);
      } else if (escEnd > end) {
        escEnd = end;
      }
      e.emit(j, escEnd, TokenKind.Escape);
      j = escEnd;
      seg = j;
      continue;
    }
    j++;
  }
  if (seg < end) e.emit(seg, end, kind);
  return end;
}

function scanJSON(src: string, e: Emitter): void {
  const n = src.length;
  let i = 0;
  const objStack: boolean[] = [];
  let expectKey = false;
  while (i < n && !e.stopped()) {
    const ch = src.charCodeAt(i);
    if (ch === 32 || ch === 9 || ch === 10 || ch === 13) {
      i++;
    } else if (ch === 47 && i + 1 < n && src.charCodeAt(i + 1) === 47) {
      const nl = src.indexOf("\n", i + 2);
      const end = nl >= 0 ? nl : n;
      e.emit(i, end, TokenKind.Comment);
      i = end;
    } else if (ch === 47 && i + 1 < n && src.charCodeAt(i + 1) === 42) {
      const cur = new Cursor(src, i + 2);
      cur.scanUntil("*/");
      e.emit(i, cur.pos, TokenKind.Comment);
      i = cur.pos;
    } else if (ch === 34 || ch === 39) {
      i = scanJSONString(src, i, ch, expectKey, e);
      expectKey = false;
    } else if (ch === 45 || (ch >= 48 && ch <= 57)) {
      const start = i;
      if (ch === 45) i++;
      while (i < n && isHexOrNumByte(src.charCodeAt(i))) i++;
      if (i > start + 1 || (ch >= 48 && ch <= 57)) {
        e.emit(start, i, TokenKind.Number);
      } else {
        e.emit(start, i, TokenKind.Operator);
      }
      expectKey = false;
    } else if (
      ch === 123 ||
      ch === 125 ||
      ch === 91 ||
      ch === 93 ||
      ch === 58 ||
      ch === 44
    ) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      if (ch === 123) {
        objStack.push(true);
        expectKey = true;
      } else if (ch === 91) {
        objStack.push(false);
        expectKey = false;
      } else if (ch === 125 || ch === 93) {
        objStack.pop();
        expectKey = false;
      } else if (ch === 58) {
        expectKey = false;
      } else {
        expectKey = objStack.length > 0 && objStack[objStack.length - 1]!;
      }
      i++;
    } else if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (
        i < n &&
        (isIdentCont(src.charCodeAt(i)) || src.charCodeAt(i) === 45)
      ) {
        i++;
      }
      const w = src.slice(start, i);
      let k = i;
      while (k < n && (src.charCodeAt(k) === 32 || src.charCodeAt(k) === 9))
        k++;
      if (k < n && src.charCodeAt(k) === 58) {
        e.emit(start, i, TokenKind.Property);
      } else if (
        w === "true" ||
        w === "false" ||
        w === "null" ||
        w === "Infinity" ||
        w === "NaN"
      ) {
        e.emit(start, i, TokenKind.Constant);
      } else if (expectKey) {
        e.emit(start, i, TokenKind.Property);
      }
      expectKey = false;
    } else {
      i++;
    }
  }
}

/** Returns the JSON / JSONC / JSON5 grammar. */
export const json: () => Grammar = /*@__PURE__*/ onceGrammar(
  () => new Grammar("json", scanJSON, "jsonc", "json5", "jsonl", "ndjson"),
);
