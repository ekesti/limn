import { Cursor, isIdentCont, isIdentStart, scanEscape } from "../cursor.js";
import type { Emitter, Grammar } from "../engine.js";
import { TokenKind } from "../token.js";
import { buildCodeGrammar, type CustomHook, onceGrammar } from "./code.js";
import { scanStringDelim } from "./shared.js";
import {
  specC,
  specCpp,
  specCs,
  specGlsl,
  specPhp,
  specRs,
  specZig,
} from "./specs_gen.js";

function cPreprocessorHook(self: () => Grammar): CustomHook {
  return {
    leadBytes: "#",
    scan: (src, pos, lineStart, e) =>
      lineStart ? scanCPreprocessor(src, pos, self(), e) : 0,
  };
}

/** Returns the C grammar. */
export const c: () => Grammar = /*@__PURE__*/ onceGrammar(() =>
  buildCodeGrammar(specC, cPreprocessorHook(c)),
);

/** Returns the C++ grammar. */
export const cpp: () => Grammar = /*@__PURE__*/ onceGrammar(() =>
  buildCodeGrammar(specCpp, cPreprocessorHook(cpp), {
    leadBytes: "R",
    scan: tryCPPRawString,
  }),
);

/** Returns the C# grammar. */
export const cs: () => Grammar = /*@__PURE__*/ onceGrammar(() =>
  buildCodeGrammar(specCs, cPreprocessorHook(cs)),
);

/** Returns the GLSL shader grammar. */
export const glsl: () => Grammar = /*@__PURE__*/ onceGrammar(() =>
  buildCodeGrammar(specGlsl, cPreprocessorHook(glsl)),
);

/** Returns the Rust grammar. */
export const rs: () => Grammar = /*@__PURE__*/ onceGrammar(() =>
  buildCodeGrammar(
    specRs,
    { leadBytes: "#", scan: tryRustCustom },
    { leadBytes: "rbc", scan: tryRustString },
    { leadBytes: "'", scan: scanRustLifetimeOrChar },
  ),
);

/** Returns the Zig grammar. */
export const zig: () => Grammar = /*@__PURE__*/ onceGrammar(() =>
  buildCodeGrammar(specZig, { leadBytes: "\\@", scan: tryZigCustom }),
);

/** Returns the PHP grammar. */
export const php: () => Grammar = /*@__PURE__*/ onceGrammar(() =>
  buildCodeGrammar(specPhp, { leadBytes: "<?", scan: tryPHPTag }),
);

function scanCPreprocessor(
  src: string,
  pos: number,
  self: Grammar,
  e: Emitter,
): number {
  const n = src.length;
  const nl = src.indexOf("\n", pos + 1);
  let end = nl >= 0 ? nl : n;
  while (end < n && end > pos && src.charCodeAt(end - 1) === 92) {
    const nextNL = src.indexOf("\n", end + 1);
    if (nextNL < 0) {
      end = n;
      break;
    }
    end = nextNL;
  }

  let cur = pos + 1;
  while (
    cur < end &&
    (src.charCodeAt(cur) === 32 || src.charCodeAt(cur) === 9)
  ) {
    cur++;
  }
  const kwStart = cur;
  while (cur < end && isIdentCont(src.charCodeAt(cur))) {
    cur++;
  }
  if (cur > kwStart) {
    e.emit(pos, cur, TokenKind.Keyword);
    if (src.slice(kwStart, cur) === "include") {
      let rest = cur;
      while (
        rest < end &&
        (src.charCodeAt(rest) === 32 || src.charCodeAt(rest) === 9)
      ) {
        rest++;
      }
      if (rest < end && src.charCodeAt(rest) === 60) {
        const closeIdx = src.indexOf(">", rest);
        if (closeIdx >= 0 && closeIdx < end) {
          e.emit(rest, closeIdx + 1, TokenKind.String);
          return end;
        }
      }
    }
  } else {
    e.emit(pos, pos + 1, TokenKind.Keyword);
  }
  if (cur < end) {
    e.embed(src, cur, end, self, TokenKind.Plain);
  }
  return end;
}

function tryCPPRawString(
  src: string,
  pos: number,
  _ls: boolean,
  e: Emitter,
): number {
  const n = src.length;
  if (
    src.charCodeAt(pos) !== 82 ||
    pos + 1 >= n ||
    src.charCodeAt(pos + 1) !== 34
  ) {
    return 0;
  }
  const paren = src.indexOf("(", pos + 2);
  if (paren < 0 || paren - (pos + 2) > 16) {
    return 0;
  }
  const delim = src.slice(pos + 2, paren);
  for (let i = 0; i < delim.length; i++) {
    const c = delim.charCodeAt(i);
    if (c === 32 || c === 9 || c === 10 || c === 13 || c === 92 || c === 41) {
      return 0;
    }
  }
  const closeSeq = ")" + delim + '"';
  const bodyStart = paren + 1;
  const idx = src.indexOf(closeSeq, bodyStart);
  if (idx >= 0) {
    const end = idx + closeSeq.length;
    e.emit(pos, end, TokenKind.String);
    return end;
  }
  e.emit(pos, n, TokenKind.String);
  return n;
}

function tryRustString(
  src: string,
  pos: number,
  _ls: boolean,
  e: Emitter,
): number {
  const n = src.length;
  let p = pos;
  const ch = src.charCodeAt(p);
  if (ch === 98 || ch === 99) {
    p++;
    if (p < n && src.charCodeAt(p) === 114) {
      p++;
    }
  } else if (ch === 114) {
    p++;
  }
  if (p >= n) {
    return 0;
  }
  if (
    src.charCodeAt(pos) !== 114 &&
    p === pos + 1 &&
    src.charCodeAt(p) === 34
  ) {
    return scanStringDelim(src, pos, p + 1, '"', true, false, true, e);
  }
  if (src.charCodeAt(p) === 34) {
    return scanStringDelim(src, pos, p + 1, '"', true, true, false, e);
  }
  if (src.charCodeAt(p) === 35) {
    let hashes = 0;
    while (p < n && src.charCodeAt(p) === 35) {
      hashes++;
      p++;
    }
    if (p < n && src.charCodeAt(p) === 34) {
      let i = p + 1;
      while (i < n) {
        const idx = src.indexOf('"', i);
        if (idx >= 0) {
          const qPos = idx + 1;
          if (qPos + hashes <= n) {
            let match = true;
            for (let k = 0; k < hashes; k++) {
              if (src.charCodeAt(qPos + k) !== 35) {
                match = false;
                break;
              }
            }
            if (match) {
              const end = qPos + hashes;
              e.emit(pos, end, TokenKind.String);
              return end;
            }
          }
          i = qPos;
          continue;
        }
        break;
      }
      e.emit(pos, n, TokenKind.String);
      return n;
    }
  }
  return 0;
}

function scanRustLifetimeOrChar(
  src: string,
  pos: number,
  _ls: boolean,
  e: Emitter,
): number {
  const n = src.length;
  if (pos + 1 >= n) {
    e.emit(pos, n, TokenKind.Punctuation);
    return n;
  }
  const next = src.charCodeAt(pos + 1);
  if (next === 92) {
    const escEnd = scanEscape(src, pos + 1);
    if (escEnd < n && src.charCodeAt(escEnd) === 39) {
      const end = escEnd + 1;
      e.emit(pos, pos + 1, TokenKind.String);
      e.emit(pos + 1, escEnd, TokenKind.Escape);
      e.emit(escEnd, end, TokenKind.String);
      return end;
    }
    return scanStringDelim(src, pos, pos + 1, "'", false, false, true, e);
  }
  for (let k = 1; k <= 4 && pos + 1 + k < n; k++) {
    const c = src.charCodeAt(pos + 1 + k);
    if (c === 10) break;
    if (c === 39) {
      const end = pos + 2 + k;
      e.emit(pos, end, TokenKind.String);
      return end;
    }
  }
  if (isIdentStart(next)) {
    let end = pos + 2;
    while (end < n && isIdentCont(src.charCodeAt(end))) {
      end++;
    }
    e.emit(
      pos,
      end,
      src.slice(pos + 1, end) === "static" ? TokenKind.Keyword : TokenKind.Type,
    );
    return end;
  }
  e.emit(pos, pos + 1, TokenKind.Punctuation);
  return pos + 1;
}

function tryRustCustom(
  src: string,
  pos: number,
  _ls: boolean,
  e: Emitter,
): number {
  const n = src.length;
  if (
    src.charCodeAt(pos) === 35 &&
    pos + 1 < n &&
    (src.charCodeAt(pos + 1) === 91 ||
      (src.charCodeAt(pos + 1) === 33 &&
        pos + 2 < n &&
        src.charCodeAt(pos + 2) === 91))
  ) {
    const cur = new Cursor(src, pos + 1);
    if (cur.peek() === 33) {
      cur.pos++;
    }
    cur.pos++;
    cur.scanBalanced(91, 93, true);
    e.emit(pos, cur.pos, TokenKind.Variable);
    return cur.pos;
  }
  return 0;
}

function tryZigCustom(
  src: string,
  pos: number,
  _ls: boolean,
  e: Emitter,
): number {
  const n = src.length;
  if (
    src.charCodeAt(pos) === 92 &&
    pos + 1 < n &&
    src.charCodeAt(pos + 1) === 92
  ) {
    const nl = src.indexOf("\n", pos + 2);
    const end = nl >= 0 ? nl : n;
    e.emit(pos, end, TokenKind.String);
    return end;
  }
  if (
    src.charCodeAt(pos) === 64 &&
    pos + 1 < n &&
    isIdentStart(src.charCodeAt(pos + 1))
  ) {
    let end = pos + 2;
    while (end < n && isIdentCont(src.charCodeAt(end))) {
      end++;
    }
    e.emit(pos, end, TokenKind.Func);
    return end;
  }
  return 0;
}

function tryPHPTag(
  src: string,
  pos: number,
  _ls: boolean,
  e: Emitter,
): number {
  if (src.startsWith("<?php", pos)) {
    e.emit(pos, pos + 5, TokenKind.Keyword);
    return pos + 5;
  }
  if (src.startsWith("<?=", pos)) {
    e.emit(pos, pos + 3, TokenKind.Keyword);
    return pos + 3;
  }
  if (src.startsWith("?>", pos)) {
    e.emit(pos, pos + 2, TokenKind.Keyword);
    return pos + 2;
  }
  return 0;
}
