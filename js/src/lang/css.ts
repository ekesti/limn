import {
  Cursor,
  isDigit,
  isHexDigit,
  isIdentCont,
  isIdentStart,
} from "../cursor.js";
import { type Emitter, Grammar } from "../engine.js";
import { TokenKind } from "../token.js";
import { onceGrammar } from "./code.js";

function isHexColor(src: string, start: number, end: number): boolean {
  const len = end - start;
  if (len !== 3 && len !== 4 && len !== 6 && len !== 8) return false;
  for (let i = start; i < end; i++) {
    if (!isHexDigit(src.charCodeAt(i))) return false;
  }
  return true;
}

function lookaheadCSSColon(src: string, pos: number): boolean {
  const n = src.length;
  while (pos < n && (src.charCodeAt(pos) === 32 || src.charCodeAt(pos) === 9))
    pos++;
  return (
    pos < n &&
    src.charCodeAt(pos) === 58 &&
    (pos + 1 >= n || src.charCodeAt(pos + 1) !== 58)
  );
}

function scanStylesheet(src: string, scssMode: boolean, e: Emitter): void {
  const n = src.length;
  let i = 0;
  let braceDepth = 0;

  while (i < n && !e.stopped()) {
    const ch = src.charCodeAt(i);
    if (ch === 32 || ch === 9 || ch === 10 || ch === 13) {
      i++;
    } else if (ch === 47 && i + 1 < n && src.charCodeAt(i + 1) === 42) {
      const cur = new Cursor(src, i + 2);
      cur.scanUntil("*/");
      e.emit(i, cur.pos, TokenKind.Comment);
      i = cur.pos;
    } else if (
      scssMode &&
      ch === 47 &&
      i + 1 < n &&
      src.charCodeAt(i + 1) === 47
    ) {
      const nl = src.indexOf("\n", i + 2);
      const end = nl >= 0 ? nl : n;
      e.emit(i, end, TokenKind.Comment);
      i = end;
    } else if (ch === 34 || ch === 39) {
      const cur = new Cursor(src, i);
      cur.scanQuoted(ch, false, false);
      e.emit(i, cur.pos, TokenKind.String);
      i = cur.pos;
    } else if (ch === 64) {
      const s = i;
      i++;
      while (
        i < n &&
        (isIdentCont(src.charCodeAt(i)) || src.charCodeAt(i) === 45)
      )
        i++;
      e.emit(s, i, TokenKind.Keyword);
    } else if (scssMode && ch === 36) {
      const s = i;
      i++;
      while (
        i < n &&
        (isIdentCont(src.charCodeAt(i)) || src.charCodeAt(i) === 45)
      )
        i++;
      e.emit(s, i, TokenKind.Variable);
    } else if (ch === 35) {
      const s = i;
      i++;
      while (
        i < n &&
        (isIdentCont(src.charCodeAt(i)) || src.charCodeAt(i) === 45)
      )
        i++;
      e.emit(
        s,
        i,
        braceDepth > 0 && isHexColor(src, s + 1, i)
          ? TokenKind.Number
          : TokenKind.Type,
      );
    } else if (ch === 123) {
      braceDepth++;
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
    } else if (ch === 125) {
      if (braceDepth > 0) braceDepth--;
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
    } else if (
      ch === 40 ||
      ch === 41 ||
      ch === 91 ||
      ch === 93 ||
      ch === 44 ||
      ch === 59 ||
      ch === 58
    ) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
    } else if (
      isDigit(ch) ||
      (ch === 46 && i + 1 < n && isDigit(src.charCodeAt(i + 1)))
    ) {
      const s = i;
      if (ch === 46) i++;
      while (i < n && (isDigit(src.charCodeAt(i)) || src.charCodeAt(i) === 46))
        i++;
      while (i < n) {
        const b = src.charCodeAt(i);
        if ((b >= 97 && b <= 122) || b === 37) i++;
        else break;
      }
      e.emit(s, i, TokenKind.Number);
    } else if (ch === 33 && src.startsWith("!important", i)) {
      e.emit(i, i + 10, TokenKind.Keyword);
      i += 10;
    } else if (
      ch === 46 &&
      i + 1 < n &&
      (isIdentStart(src.charCodeAt(i + 1)) || src.charCodeAt(i + 1) === 45)
    ) {
      const s = i;
      i++;
      while (
        i < n &&
        (isIdentCont(src.charCodeAt(i)) || src.charCodeAt(i) === 45)
      )
        i++;
      e.emit(s, i, TokenKind.Type);
    } else if (isIdentStart(ch) || ch === 45) {
      const s = i;
      i++;
      while (
        i < n &&
        (isIdentCont(src.charCodeAt(i)) || src.charCodeAt(i) === 45)
      )
        i++;
      if (i < n && src.charCodeAt(i) === 40) {
        e.emit(s, i, TokenKind.Func);
      } else if (braceDepth > 0 && lookaheadCSSColon(src, i)) {
        e.emit(s, i, TokenKind.Property);
      } else {
        const w = src.slice(s, i);
        if (
          w === "inherit" ||
          w === "initial" ||
          w === "unset" ||
          w === "none" ||
          w === "auto"
        ) {
          e.emit(s, i, TokenKind.Constant);
        }
      }
    } else {
      i++;
    }
  }
}

/** Returns the CSS grammar. */
export const css: () => Grammar = /*@__PURE__*/ onceGrammar(
  () => new Grammar("css", (src, e) => scanStylesheet(src, false, e)),
);

/** Returns the SCSS / Sass / Less grammar. */
export const scss: () => Grammar = /*@__PURE__*/ onceGrammar(
  () =>
    new Grammar(
      "scss",
      (src, e) => scanStylesheet(src, true, e),
      "sass",
      "less",
    ),
);
