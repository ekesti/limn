import {
  Cursor,
  emitCommentWithTodo,
  isDigit,
  isHexDigit,
} from "../cursor.js";
import { type Emitter, Grammar } from "../engine.js";
import { TokenKind } from "../token.js";
import { onceGrammar } from "./code.js";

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

function emitYAMLScalar(src: string, s: number, valEnd: number, e: Emitter): void {
  const w = src.slice(s, valEnd);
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
      e.emit(s, valEnd, TokenKind.Constant);
      break;
    default:
      e.emit(
        s,
        valEnd,
        looksLikeNumber(w) ? TokenKind.Number : TokenKind.String,
      );
      break;
  }
}

function scanYAMLValue(
  src: string,
  start: number,
  end: number,
  e: Emitter,
): void {
  let i = start;
  let flow = 0;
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
      const nextAfterColon = k + 1 < end ? src.charCodeAt(k + 1) : 0;
      if (
        k < end &&
        src.charCodeAt(k) === 58 &&
        (k + 1 === end ||
          nextAfterColon === 32 ||
          (flow > 0 &&
            (nextAfterColon === 9 ||
              nextAfterColon === 44 ||
              nextAfterColon === 93 ||
              nextAfterColon === 125)))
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
      while (i < end) {
        const b = src.charCodeAt(i);
        if (
          b === 32 ||
          b === 9 ||
          (flow > 0 && (b === 44 || b === 93 || b === 125))
        ) {
          break;
        }
        i++;
      }
      e.emit(s, i, TokenKind.Type);
    } else if (ch === 91 || ch === 123) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      flow++;
      i++;
    } else if (ch === 93 || ch === 125) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      if (flow > 0) flow--;
      i++;
    } else if (ch === 44 || ch === 58) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
    } else if (flow === 0 && (ch === 124 || ch === 62)) {
      if (
        i === start ||
        src.charCodeAt(i - 1) === 32 ||
        src.charCodeAt(i - 1) === 9
      ) {
        e.emit(i, i + 1, TokenKind.Operator);
      }
      i++;
    } else {
      const s = i;
      let isKey = false;
      if (flow === 0) {
        while (i < end) {
          if (
            src.charCodeAt(i) === 35 &&
            (src.charCodeAt(i - 1) === 32 || src.charCodeAt(i - 1) === 9)
          ) {
            break;
          }
          i++;
        }
      } else {
        while (i < end) {
          const b = src.charCodeAt(i);
          if (b === 44 || b === 93 || b === 125) break;
          if (
            b === 35 &&
            (src.charCodeAt(i - 1) === 32 || src.charCodeAt(i - 1) === 9)
          ) {
            break;
          }
          if (b === 58) {
            const nxt = i + 1 < end ? src.charCodeAt(i + 1) : 0;
            if (
              i + 1 === end ||
              nxt === 32 ||
              nxt === 9 ||
              nxt === 44 ||
              nxt === 93 ||
              nxt === 125
            ) {
              isKey = true;
              break;
            }
          }
          i++;
        }
      }
      let valEnd = i;
      while (
        valEnd > s &&
        (src.charCodeAt(valEnd - 1) === 32 || src.charCodeAt(valEnd - 1) === 9)
      ) {
        valEnd--;
      }
      if (valEnd > s) {
        if (isKey) {
          e.emit(s, valEnd, TokenKind.Property);
        } else {
          emitYAMLScalar(src, s, valEnd, e);
        }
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
