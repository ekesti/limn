import { Cursor, isIdentCont, isIdentStart } from "../cursor.js";
import type { Emitter, Grammar } from "../engine.js";
import { TokenKind } from "../token.js";

export function isJSControlFlowWithParen(w: string): boolean {
  switch (w) {
    case "if":
    case "for":
    case "while":
    case "switch":
    case "catch":
    case "with":
    case "return":
    case "throw":
    case "typeof":
    case "await":
    case "yield":
    case "new":
    case "super":
    case "import":
    case "case":
      return true;
    default:
      return false;
  }
}

export function canJSKeywordPrecedeRegex(w: string): boolean {
  return w !== "this" && w !== "super" && w !== "debugger";
}

export function hasJSCallParen(src: string, pos: number): boolean {
  const n = src.length;
  while (pos < n && (src.charCodeAt(pos) === 32 || src.charCodeAt(pos) === 9)) {
    pos++;
  }
  if (
    pos + 1 < n &&
    src.charCodeAt(pos) === 63 &&
    src.charCodeAt(pos + 1) === 46
  ) {
    pos += 2;
    while (
      pos < n &&
      (src.charCodeAt(pos) === 32 || src.charCodeAt(pos) === 9)
    ) {
      pos++;
    }
  }
  return pos < n && src.charCodeAt(pos) === 40;
}

export function hasJSPropColon(src: string, pos: number): boolean {
  const n = src.length;
  while (pos < n && (src.charCodeAt(pos) === 32 || src.charCodeAt(pos) === 9)) {
    pos++;
  }
  if (
    pos + 1 < n &&
    src.charCodeAt(pos) === 63 &&
    src.charCodeAt(pos + 1) === 58
  ) {
    return true;
  }
  return (
    pos < n &&
    src.charCodeAt(pos) === 58 &&
    (pos + 1 >= n || src.charCodeAt(pos + 1) !== 58)
  );
}

function skipJSNonCode(src: string, pos: number, limit: number): number {
  const ch = src.charCodeAt(pos);
  if (ch === 34 || ch === 39 || ch === 96) {
    pos++;
    while (pos < limit) {
      const b = src.charCodeAt(pos);
      if (b === 92) {
        pos += 2;
        continue;
      }
      if (b === ch) return pos + 1;
      if (b === 10 && ch !== 96) return pos;
      pos++;
    }
    return limit;
  }
  if (ch === 47 && pos + 1 < limit) {
    const next = src.charCodeAt(pos + 1);
    if (next === 47) {
      pos += 2;
      while (pos < limit && src.charCodeAt(pos) !== 10) pos++;
      return pos;
    }
    if (next === 42) {
      pos += 2;
      while (
        pos + 1 < limit &&
        (src.charCodeAt(pos) !== 42 || src.charCodeAt(pos + 1) !== 47)
      ) {
        pos++;
      }
      return pos + 1 < limit ? pos + 2 : limit;
    }
  }
  return pos;
}

export function isJSFuncRHS(src: string, pos: number): boolean {
  const limit = Math.min(src.length, pos + 256);
  while (
    pos < limit &&
    (src.charCodeAt(pos) === 32 || src.charCodeAt(pos) === 9)
  ) {
    pos++;
  }
  if (
    pos + 1 >= limit ||
    src.charCodeAt(pos) !== 61 ||
    src.charCodeAt(pos + 1) === 61 ||
    src.charCodeAt(pos + 1) === 62
  ) {
    return false;
  }
  pos++;
  while (
    pos < limit &&
    (src.charCodeAt(pos) === 32 || src.charCodeAt(pos) === 9)
  ) {
    pos++;
  }
  if (
    pos + 6 <= limit &&
    src.startsWith("async", pos) &&
    (src.charCodeAt(pos + 5) === 32 || src.charCodeAt(pos + 5) === 9)
  ) {
    pos += 5;
    while (
      pos < limit &&
      (src.charCodeAt(pos) === 32 || src.charCodeAt(pos) === 9)
    ) {
      pos++;
    }
  }
  if (
    pos + 8 <= limit &&
    src.startsWith("function", pos) &&
    (pos + 8 === src.length ||
      (!isIdentCont(src.charCodeAt(pos + 8)) && src.charCodeAt(pos + 8) !== 36))
  ) {
    return true;
  }
  if (pos < limit && src.charCodeAt(pos) === 60) {
    pos++;
    let depth = 1;
    while (pos < limit && depth > 0) {
      const next = skipJSNonCode(src, pos, limit);
      if (next !== pos) {
        pos = next;
        continue;
      }
      const b = src.charCodeAt(pos);
      if (b === 10 || b === 59 || b === 123) return false;
      if (b === 60) depth++;
      else if (b === 62 && src.charCodeAt(pos - 1) !== 61) depth--;
      pos++;
    }
    if (depth !== 0) return false;
    while (
      pos < limit &&
      (src.charCodeAt(pos) === 32 || src.charCodeAt(pos) === 9)
    ) {
      pos++;
    }
  }
  if (pos < limit && src.charCodeAt(pos) === 40) {
    pos++;
    let depth = 1;
    while (pos < limit && depth > 0) {
      const next = skipJSNonCode(src, pos, limit);
      if (next !== pos) {
        pos = next;
        continue;
      }
      const b = src.charCodeAt(pos);
      if (b === 59) return false;
      if (b === 40) depth++;
      else if (b === 41) depth--;
      pos++;
    }
    if (depth !== 0) return false;
    while (
      pos < limit &&
      (src.charCodeAt(pos) === 32 || src.charCodeAt(pos) === 9)
    ) {
      pos++;
    }
    if (
      pos + 1 < limit &&
      src.charCodeAt(pos) === 61 &&
      src.charCodeAt(pos + 1) === 62
    ) {
      return true;
    }
    if (pos < limit && src.charCodeAt(pos) === 58) {
      pos++;
      let retDepth = 0;
      while (pos < limit) {
        const next = skipJSNonCode(src, pos, limit);
        if (next !== pos) {
          pos = next;
          continue;
        }
        const b = src.charCodeAt(pos);
        if (b === 10 || b === 59) return false;
        if (b === 44 || b === 41) {
          if (retDepth === 0) return false;
          if (b === 41) retDepth--;
        } else if (b === 40 || b === 91 || b === 123 || b === 60) {
          retDepth++;
        } else if (b === 93 || b === 125) {
          if (retDepth > 0) retDepth--;
        } else if (b === 62) {
          if (retDepth > 0 && src.charCodeAt(pos - 1) !== 61) retDepth--;
        } else if (
          b === 61 &&
          pos + 1 < limit &&
          src.charCodeAt(pos + 1) === 62
        ) {
          return true;
        }
        pos++;
      }
    }
    return false;
  }
  if (
    pos < limit &&
    (isIdentStart(src.charCodeAt(pos)) || src.charCodeAt(pos) === 36)
  ) {
    pos++;
    while (
      pos < limit &&
      (isIdentCont(src.charCodeAt(pos)) || src.charCodeAt(pos) === 36)
    ) {
      pos++;
    }
    while (
      pos < limit &&
      (src.charCodeAt(pos) === 32 || src.charCodeAt(pos) === 9)
    ) {
      pos++;
    }
    return (
      pos + 1 < limit &&
      src.charCodeAt(pos) === 61 &&
      src.charCodeAt(pos + 1) === 62
    );
  }
  return false;
}

function isRegexFlagByte(ch: number): boolean {
  return (
    ch === 100 ||
    ch === 103 ||
    ch === 105 ||
    ch === 109 ||
    ch === 115 ||
    ch === 117 ||
    ch === 118 ||
    ch === 121
  );
}

export function tryJSSlashRegex(src: string, pos: number, e: Emitter): number {
  const n = src.length;
  let i = pos + 1;
  if (i >= n) return 0;
  const first = src.charCodeAt(i);
  if (first === 47 || first === 42 || first === 10) return 0;
  let inClass = false;
  while (i < n) {
    const ch = src.charCodeAt(i);
    if (ch === 10) return 0;
    if (ch === 92) {
      i += 2;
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
      i++;
      while (i < n && isRegexFlagByte(src.charCodeAt(i))) {
        i++;
      }
      e.embed(src, pos, i, e.lookup("regex"), TokenKind.String);
      return i;
    }
    i++;
  }
  return 0;
}

export function tryJSXTag(
  src: string,
  pos: number,
  exprLang: Grammar,
  e: Emitter,
): number {
  const n = src.length;
  if (pos + 1 >= n) return 0;
  const next = src.charCodeAt(pos + 1);
  if (next !== 62 && next !== 47 && !isIdentStart(next) && next !== 36) {
    return 0;
  }
  const cur = new Cursor(src, pos);
  if (cur.hasPrefix("<>")) {
    e.emit(pos, pos + 2, TokenKind.Punctuation);
    return pos + 2;
  }
  if (cur.hasPrefix("</>")) {
    e.emit(pos, pos + 3, TokenKind.Punctuation);
    return pos + 3;
  }
  let isClose = false;
  if (next === 47) {
    isClose = true;
    cur.pos += 2;
    e.emit(pos, pos + 2, TokenKind.Punctuation);
  } else {
    cur.pos++;
    e.emit(pos, pos + 1, TokenKind.Punctuation);
  }
  const nameStart = cur.pos;
  while (cur.pos < n) {
    const b = src.charCodeAt(cur.pos);
    if (isIdentCont(b) || b === 46 || b === 45) cur.pos++;
    else break;
  }
  if (cur.pos === nameStart) return 0;
  const firstCode = src.charCodeAt(nameStart);
  e.emit(
    nameStart,
    cur.pos,
    firstCode >= 65 && firstCode <= 90 ? TokenKind.Type : TokenKind.Variable,
  );
  if (isClose) {
    cur.skipWhitespace();
    if (cur.peek() === 62) {
      e.emit(cur.pos, cur.pos + 1, TokenKind.Punctuation);
      return cur.pos + 1;
    }
    return cur.pos;
  }

  while (cur.pos < n) {
    cur.skipWhitespace();
    if (cur.eof()) return cur.pos;
    if (cur.hasPrefix("/>")) {
      e.emit(cur.pos, cur.pos + 2, TokenKind.Punctuation);
      return cur.pos + 2;
    }
    if (cur.peek() === 62) {
      e.emit(cur.pos, cur.pos + 1, TokenKind.Punctuation);
      return cur.pos + 1;
    }
    if (cur.peek() === 123) {
      const openPos = cur.pos;
      e.emit(openPos, openPos + 1, TokenKind.Punctuation);
      cur.pos++;
      const closed = cur.scanBalanced(123, 125, true);
      const exprEnd = closed ? cur.pos - 1 : cur.pos;
      e.embed(src, openPos + 1, exprEnd, exprLang, TokenKind.Plain);
      if (closed) e.emit(exprEnd, cur.pos, TokenKind.Punctuation);
      continue;
    }
    const attrStart = cur.pos;
    while (cur.pos < n) {
      const b = src.charCodeAt(cur.pos);
      if (isIdentCont(b) || b === 45 || b === 58) cur.pos++;
      else break;
    }
    if (cur.pos === attrStart) {
      cur.pos++;
      continue;
    }
    e.emit(attrStart, cur.pos, TokenKind.Property);
    cur.skipWhitespace();
    if (cur.peek() !== 61) continue;
    e.emit(cur.pos, cur.pos + 1, TokenKind.Operator);
    cur.pos++;
    cur.skipWhitespace();
    const valCh = cur.peek();
    if (valCh === 34 || valCh === 39) {
      const vs = cur.pos;
      cur.scanQuoted(valCh, false, false);
      e.emit(vs, cur.pos, TokenKind.String);
    } else if (valCh === 123) {
      const openPos = cur.pos;
      e.emit(openPos, openPos + 1, TokenKind.Punctuation);
      cur.pos++;
      const closed = cur.scanBalanced(123, 125, true);
      const exprEnd = closed ? cur.pos - 1 : cur.pos;
      e.embed(src, openPos + 1, exprEnd, exprLang, TokenKind.Plain);
      if (closed) e.emit(exprEnd, cur.pos, TokenKind.Punctuation);
    }
  }
  return cur.pos;
}
