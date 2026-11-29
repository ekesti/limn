import { Cursor, emitCommentWithTodo, isDigit } from "../cursor.js";
import { type Emitter, Grammar } from "../engine.js";
import { TokenKind } from "../token.js";
import { onceGrammar } from "./code.js";

export function looksLikeNumber(w: string): boolean {
  if (w === "") return false;
  let i = 0;
  const first = w.charCodeAt(0);
  if (first === 45 || first === 43) {
    i++;
    if (i >= w.length) return false;
  }
  if (!isDigit(w.charCodeAt(i))) return false;
  for (; i < w.length; i++) {
    const c = w.charCodeAt(i);
    if (
      isDigit(c) ||
      c === 46 ||
      c === 95 ||
      c === 120 ||
      c === 88 ||
      c === 101 ||
      c === 69 ||
      c === 43 ||
      c === 45 ||
      (c >= 97 && c <= 102) ||
      (c >= 65 && c <= 70)
    ) {
      continue;
    }
    return false;
  }
  return true;
}

function findYAMLKeyColon(src: string, start: number, end: number): number {
  for (let i = start; i < end; i++) {
    const ch = src.charCodeAt(i);
    if (ch === 35 && i > start && src.charCodeAt(i - 1) === 32) {
      return -1;
    }
    if (
      ch === 58 &&
      (i + 1 === end ||
        src.charCodeAt(i + 1) === 32 ||
        src.charCodeAt(i + 1) === 9)
    ) {
      return i;
    }
  }
  return -1;
}

function scanYAMLValue(
  src: string,
  start: number,
  end: number,
  e: Emitter,
): void {
  let i = start;
  while (i < end && !e.stopped()) {
    const ch = src.charCodeAt(i);
    if (ch === 32 || ch === 9) {
      i++;
    } else if (
      ch === 35 &&
      (i === start ||
        src.charCodeAt(i - 1) === 32 ||
        src.charCodeAt(i - 1) === 9)
    ) {
      emitCommentWithTodo(src, i, end, e);
      return;
    } else if (ch === 34 || ch === 39) {
      const cur = new Cursor(src.slice(0, end), i);
      cur.scanQuoted(ch, false, ch === 39);
      let k = cur.pos;
      while (k < end && (src.charCodeAt(k) === 32 || src.charCodeAt(k) === 9))
        k++;
      if (
        k < end &&
        src.charCodeAt(k) === 58 &&
        (k + 1 === end || src.charCodeAt(k + 1) === 32)
      ) {
        e.emit(i, cur.pos, TokenKind.Property);
      } else {
        e.emit(i, cur.pos, TokenKind.String);
      }
      i = cur.pos;
    } else if (ch === 38 || ch === 42) {
      const s = i;
      i++;
      while (i < end) {
        const b = src.charCodeAt(i);
        if (b !== 32 && b !== 9 && b !== 44 && b !== 93 && b !== 125) i++;
        else break;
      }
      e.emit(s, i, TokenKind.Variable);
    } else if (ch === 33 && i + 1 < end) {
      const s = i;
      i++;
      while (i < end && src.charCodeAt(i) !== 32 && src.charCodeAt(i) !== 9)
        i++;
      e.emit(s, i, TokenKind.Type);
    } else if (
      ch === 91 ||
      ch === 93 ||
      ch === 123 ||
      ch === 125 ||
      ch === 44 ||
      ch === 58
    ) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
    } else if (ch === 124 || ch === 62) {
      if (i === start || src.charCodeAt(i - 1) === 32) {
        e.emit(i, i + 1, TokenKind.Operator);
      }
      i++;
    } else {
      const s = i;
      while (i < end) {
        const b = src.charCodeAt(i);
        if (b === 32 || b === 9 || b === 44 || b === 93 || b === 125) break;
        if (b === 35 && src.charCodeAt(i - 1) === 32) break;
        i++;
      }
      const w = src.slice(s, i);
      switch (w) {
        case "true":
        case "false":
        case "yes":
        case "no":
        case "on":
        case "off":
        case "null":
        case "~":
        case "True":
        case "False":
        case "Null":
        case "TRUE":
        case "FALSE":
        case "NULL":
          e.emit(s, i, TokenKind.Constant);
          break;
        default:
          e.emit(
            s,
            i,
            looksLikeNumber(w) ? TokenKind.Number : TokenKind.String,
          );
          break;
      }
    }
  }
}

function scanYAMLLine(
  src: string,
  start: number,
  end: number,
  e: Emitter,
): void {
  let i = start;
  while (i < end && (src.charCodeAt(i) === 32 || src.charCodeAt(i) === 9)) i++;
  if (i >= end) return;
  if (src.charCodeAt(i) === 35) {
    emitCommentWithTodo(src, i, end, e);
    return;
  }
  if (
    i === start &&
    end - i >= 3 &&
    (src.startsWith("---", i) || src.startsWith("...", i))
  ) {
    const rest = i + 3;
    if (rest === end || src.charCodeAt(rest) === 32) {
      e.emit(i, rest, TokenKind.Section);
      if (rest < end) scanYAMLValue(src, rest, end, e);
      return;
    }
  }
  if (
    src.charCodeAt(i) === 45 &&
    (i + 1 === end || src.charCodeAt(i + 1) === 32)
  ) {
    e.emit(i, i + 1, TokenKind.Operator);
    i++;
    while (i < end && (src.charCodeAt(i) === 32 || src.charCodeAt(i) === 9))
      i++;
    if (i >= end) return;
  }

  const ch = src.charCodeAt(i);
  if (ch !== 34 && ch !== 39 && ch !== 91 && ch !== 123) {
    const colon = findYAMLKeyColon(src, i, end);
    if (colon >= 0) {
      let keyEnd = colon;
      while (
        keyEnd > i &&
        (src.charCodeAt(keyEnd - 1) === 32 || src.charCodeAt(keyEnd - 1) === 9)
      ) {
        keyEnd--;
      }
      if (keyEnd > i) e.emit(i, keyEnd, TokenKind.Property);
      e.emit(colon, colon + 1, TokenKind.Punctuation);
      scanYAMLValue(src, colon + 1, end, e);
      return;
    }
  }

  scanYAMLValue(src, i, end, e);
}

function scanYAML(src: string, e: Emitter): void {
  const n = src.length;
  let pos = 0;
  while (pos < n && !e.stopped()) {
    const nl = src.indexOf("\n", pos);
    const lineEnd = nl >= 0 ? nl : n;
    scanYAMLLine(src, pos, lineEnd, e);
    if (nl < 0) break;
    pos = lineEnd + 1;
  }
}

/** Returns the YAML grammar. */
export const yaml: () => Grammar = /*@__PURE__*/ onceGrammar(
  () => new Grammar("yaml", scanYAML, "yml"),
);
