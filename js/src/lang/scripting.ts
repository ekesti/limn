import {
  Cursor,
  emitCommentWithTodo,
  isIdentCont,
  isIdentStart,
} from "../cursor.js";
import type { Emitter, Grammar } from "../engine.js";
import { TokenKind } from "../token.js";
import { buildCodeGrammar, onceGrammar } from "./code.js";
import { trySlashRegex } from "./formats.js";
import { specLua, specNix, specRb } from "./specs_gen.js";

function isRubyRegexFlagByte(c: number): boolean {
  return (
    c === 105 ||
    c === 109 ||
    c === 120 ||
    c === 111 ||
    c === 117 ||
    c === 101 ||
    c === 115 ||
    c === 110
  );
}

function canRubyPrecedeRegex(src: string, pos: number): boolean {
  let p = pos;
  while (p > 0 && (src.charCodeAt(p - 1) === 32 || src.charCodeAt(p - 1) === 9)) {
    p--;
  }
  if (p === 0) return true;
  const prev = src.charCodeAt(p - 1);
  if (
    prev === 10 ||
    prev === 13 ||
    prev === 40 ||
    prev === 91 ||
    prev === 123 ||
    prev === 44 ||
    prev === 59 ||
    prev === 58 ||
    prev === 61 ||
    prev === 126 ||
    prev === 33 ||
    prev === 38 ||
    prev === 124 ||
    prev === 63 ||
    prev === 43 ||
    prev === 45 ||
    prev === 42 ||
    prev === 37 ||
    prev === 60 ||
    prev === 62 ||
    prev === 94
  ) {
    return true;
  }
  if (!isIdentCont(prev)) return false;
  let start = p - 1;
  while (start > 0 && isIdentCont(src.charCodeAt(start - 1))) {
    start--;
  }
  switch (src.slice(start, p)) {
    case "return":
    case "when":
    case "if":
    case "unless":
    case "while":
    case "until":
    case "and":
    case "or":
    case "not":
    case "in":
    case "then":
    case "else":
    case "elsif":
    case "case":
    case "do":
    case "begin":
    case "rescue":
    case "ensure":
    case "yield":
    case "raise":
      return true;
    default:
      return false;
  }
}

function tryRubyCustom(
  src: string,
  pos: number,
  lineStart: boolean,
  e: Emitter,
): number {
  const n = src.length;
  if (src.charCodeAt(pos) === 47) {
    if (canRubyPrecedeRegex(src, pos)) {
      return trySlashRegex(src, pos, true, isRubyRegexFlagByte, e);
    }
    return 0;
  }
  if (lineStart && src.startsWith("=begin", pos)) {
    const idx = src.indexOf("\n=end", pos + 6);
    let end: number;
    if (idx >= 0) {
      const nl = src.indexOf("\n", idx + 5);
      end = nl >= 0 ? nl : n;
    } else {
      end = n;
    }
    e.emit(pos, end, TokenKind.Comment);
    return end;
  }
  if (
    src.charCodeAt(pos) === 58 &&
    pos + 1 < n &&
    isIdentStart(src.charCodeAt(pos + 1))
  ) {
    if (pos > 0 && isIdentCont(src.charCodeAt(pos - 1))) {
      return 0;
    }
    if (src.charCodeAt(pos + 1) === 58) {
      return 0;
    }
    let end = pos + 2;
    while (end < n) {
      const ch = src.charCodeAt(end);
      if (isIdentCont(ch) || ch === 63 || ch === 33) {
        end++;
      } else {
        break;
      }
    }
    e.emit(pos, end, TokenKind.Constant);
    return end;
  }
  return 0;
}

function scanLuaLongBracket(
  src: string,
  bodyStart: number,
  eq: number,
): number {
  const closeSeq = "]" + "=".repeat(eq) + "]";
  const idx = src.indexOf(closeSeq, bodyStart);
  return idx >= 0 ? idx + closeSeq.length : src.length;
}

function tryLuaCustom(
  src: string,
  pos: number,
  _ls: boolean,
  e: Emitter,
): number {
  const n = src.length;
  if (src.startsWith("--[", pos)) {
    let eq = 0;
    let p = pos + 3;
    while (p < n && src.charCodeAt(p) === 61) {
      eq++;
      p++;
    }
    if (p < n && src.charCodeAt(p) === 91) {
      const end = scanLuaLongBracket(src, p + 1, eq);
      emitCommentWithTodo(src, pos, end, e);
      return end;
    }
  }
  if (src.charCodeAt(pos) === 91) {
    let eq = 0;
    let p = pos + 1;
    while (p < n && src.charCodeAt(p) === 61) {
      eq++;
      p++;
    }
    if (p < n && src.charCodeAt(p) === 91) {
      const end = scanLuaLongBracket(src, p + 1, eq);
      e.emit(pos, end, TokenKind.String);
      return end;
    }
  }
  return 0;
}

function isNixPathByte(c: number): boolean {
  return isIdentCont(c) || c === 47 || c === 46 || c === 45 || c === 43;
}

function tryNixCustom(
  src: string,
  pos: number,
  _ls: boolean,
  e: Emitter,
): number {
  const n = src.length;
  const ch = src.charCodeAt(pos);
  if (ch === 39 && pos + 1 < n && src.charCodeAt(pos + 1) === 39) {
    let i = pos + 2;
    let segStart = pos;
    while (i < n) {
      if (
        src.charCodeAt(i) === 39 &&
        i + 1 < n &&
        src.charCodeAt(i + 1) === 39
      ) {
        if (
          i + 2 < n &&
          (src.charCodeAt(i + 2) === 39 || src.charCodeAt(i + 2) === 36)
        ) {
          if (i > segStart) e.emit(segStart, i, TokenKind.String);
          e.emit(i, i + 3, TokenKind.Escape);
          i += 3;
          segStart = i;
          continue;
        }
        if (i + 2 < n && src.charCodeAt(i + 2) === 92) {
          if (i > segStart) e.emit(segStart, i, TokenKind.String);
          const escEnd = Math.min(i + 4, n);
          e.emit(i, escEnd, TokenKind.Escape);
          i = escEnd;
          segStart = i;
          continue;
        }
        i += 2;
        e.emit(segStart, i, TokenKind.String);
        return i;
      }
      if (
        src.charCodeAt(i) === 36 &&
        i + 1 < n &&
        src.charCodeAt(i + 1) === 123
      ) {
        if (i > segStart) e.emit(segStart, i, TokenKind.String);
        e.emit(i, i + 2, TokenKind.Keyword);
        const cur = new Cursor(src, i + 2);
        const closed = cur.scanBalanced(123, 125, true);
        const exprEnd = closed ? cur.pos - 1 : cur.pos;
        e.embed(src, i + 2, exprEnd, nix(), TokenKind.Plain);
        if (closed) {
          e.emit(exprEnd, cur.pos, TokenKind.Keyword);
        }
        i = cur.pos;
        segStart = i;
        continue;
      }
      i++;
    }
    e.emit(segStart, n, TokenKind.String);
    return n;
  }

  if (ch === 60 && pos + 1 < n && isIdentStart(src.charCodeAt(pos + 1))) {
    let end = pos + 1;
    while (end < n) {
      const b = src.charCodeAt(end);
      if (isIdentCont(b) || b === 45 || b === 46 || b === 47) {
        end++;
      } else {
        break;
      }
    }
    if (end < n && src.charCodeAt(end) === 62) {
      e.emit(pos, end + 1, TokenKind.String);
      return end + 1;
    }
  }

  if (
    ((ch === 46 &&
      pos + 1 < n &&
      (src.charCodeAt(pos + 1) === 47 ||
        (src.charCodeAt(pos + 1) === 46 &&
          pos + 2 < n &&
          src.charCodeAt(pos + 2) === 47))) ||
      (ch === 47 &&
        (pos === 0 ||
          src.charCodeAt(pos - 1) === 32 ||
          src.charCodeAt(pos - 1) === 9 ||
          src.charCodeAt(pos - 1) === 10 ||
          src.charCodeAt(pos - 1) === 61 ||
          src.charCodeAt(pos - 1) === 91 ||
          src.charCodeAt(pos - 1) === 40))) &&
    pos + 1 < n &&
    src.charCodeAt(pos + 1) !== 42 &&
    src.charCodeAt(pos + 1) !== 47
  ) {
    let end = pos + 1;
    while (end < n && isNixPathByte(src.charCodeAt(end))) {
      end++;
    }
    if (end > pos + 1) {
      const slash = src.indexOf("/", pos);
      if (slash >= pos && slash < end) {
        e.emit(pos, end, TokenKind.String);
        return end;
      }
    }
  }

  return 0;
}

/** Returns the Ruby grammar. */
export const rb: () => Grammar = /*@__PURE__*/ onceGrammar(() =>
  buildCodeGrammar(specRb, { leadBytes: "=:/", scan: tryRubyCustom }),
);

/** Returns the Lua grammar. */
export const lua: () => Grammar = /*@__PURE__*/ onceGrammar(() =>
  buildCodeGrammar(specLua, { leadBytes: "-[", scan: tryLuaCustom }),
);

/** Returns the Nix expression grammar. */
export const nix: () => Grammar = /*@__PURE__*/ onceGrammar(() =>
  buildCodeGrammar(specNix, { leadBytes: "'<./", scan: tryNixCustom }),
);
