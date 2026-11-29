import {
  Cursor,
  emitCommentWithTodo,
  isDigit,
  isIdentCont,
  isIdentStart,
} from "../cursor.js";
import { type Emitter, Grammar } from "../engine.js";
import { TokenKind } from "../token.js";
import { onceGrammar } from "./code.js";
import { looksLikeNumber } from "./yaml.js";

function isTOMLNumCont(c: number): boolean {
  return (
    isDigit(c) ||
    c === 46 ||
    c === 95 ||
    c === 45 ||
    c === 58 ||
    c === 84 ||
    c === 90 ||
    c === 43 ||
    c === 120 ||
    c === 111 ||
    c === 98 ||
    (c >= 97 && c <= 102) ||
    (c >= 65 && c <= 70)
  );
}

function scanTOML(src: string, e: Emitter): void {
  const n = src.length;
  let i = 0;
  let lineStart = true;
  let expectVal = false;

  while (i < n && !e.stopped()) {
    const ch = src.charCodeAt(i);
    if (ch === 10) {
      lineStart = true;
      expectVal = false;
      i++;
    } else if (ch === 32 || ch === 9 || ch === 13) {
      i++;
    } else if (ch === 35) {
      const nl = src.indexOf("\n", i + 1);
      const end = nl >= 0 ? nl : n;
      emitCommentWithTodo(src, i, end, e);
      i = end;
    } else if (lineStart && !expectVal && ch === 91) {
      let end = i + 1;
      while (
        end < n &&
        src.charCodeAt(end) !== 10 &&
        src.charCodeAt(end) !== 35
      )
        end++;
      while (
        end > i &&
        (src.charCodeAt(end - 1) === 32 || src.charCodeAt(end - 1) === 9)
      )
        end--;
      e.emit(i, end, TokenKind.Section);
      i = end;
      lineStart = false;
    } else if (ch === 34 || ch === 39) {
      const raw = ch === 39;
      const triple =
        i + 2 < n &&
        src.charCodeAt(i + 1) === ch &&
        src.charCodeAt(i + 2) === ch;
      const start = i;
      if (triple) {
        const closeSeq = src.slice(start, start + 3);
        const idx = src.indexOf(closeSeq, i + 3);
        i = idx >= 0 ? idx + 3 : n;
      } else {
        const cur = new Cursor(src, i);
        cur.scanQuoted(ch, false, raw);
        i = cur.pos;
      }
      e.emit(start, i, expectVal ? TokenKind.String : TokenKind.Property);
      lineStart = false;
    } else if (ch === 61) {
      e.emit(i, i + 1, TokenKind.Operator);
      i++;
      expectVal = true;
      lineStart = false;
    } else if (
      ch === 123 ||
      ch === 125 ||
      ch === 91 ||
      ch === 93 ||
      ch === 44 ||
      ch === 46
    ) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
      lineStart = false;
    } else if (expectVal && isDigit(ch)) {
      const s = i;
      while (i < n && isTOMLNumCont(src.charCodeAt(i))) i++;
      e.emit(s, i, TokenKind.Number);
      lineStart = false;
    } else if (
      expectVal &&
      (ch === 43 || ch === 45) &&
      i + 1 < n &&
      isDigit(src.charCodeAt(i + 1))
    ) {
      const s = i;
      i++;
      while (i < n) {
        const b = src.charCodeAt(i);
        if (isDigit(b) || b === 46 || b === 95 || b === 101 || b === 69) i++;
        else break;
      }
      e.emit(s, i, TokenKind.Number);
      lineStart = false;
    } else if (isIdentStart(ch) || (!expectVal && isDigit(ch))) {
      const s = i;
      i++;
      while (
        i < n &&
        (isIdentCont(src.charCodeAt(i)) || src.charCodeAt(i) === 45)
      )
        i++;
      const w = src.slice(s, i);
      if (!expectVal) {
        e.emit(s, i, TokenKind.Property);
      } else if (w === "true" || w === "false") {
        e.emit(s, i, TokenKind.Constant);
      } else if (w === "inf" || w === "nan") {
        e.emit(s, i, TokenKind.Number);
      }
      lineStart = false;
    } else {
      i++;
      lineStart = false;
    }
  }
}

function scanINI(src: string, e: Emitter): void {
  const n = src.length;
  let pos = 0;
  while (pos < n && !e.stopped()) {
    const nl = src.indexOf("\n", pos);
    const end = nl >= 0 ? nl : n;
    let i = pos;
    while (i < end && (src.charCodeAt(i) === 32 || src.charCodeAt(i) === 9))
      i++;
    if (i < end) {
      const ch = src.charCodeAt(i);
      if (ch === 35 || ch === 59) {
        emitCommentWithTodo(src, i, end, e);
      } else if (ch === 91) {
        e.emit(i, end, TokenKind.Section);
      } else {
        let sep = -1;
        for (let k = i; k < end; k++) {
          const c = src.charCodeAt(k);
          if (c === 61 || c === 58) {
            sep = k;
            break;
          }
        }
        if (sep > i) {
          let keyEnd = sep;
          while (
            keyEnd > i &&
            (src.charCodeAt(keyEnd - 1) === 32 ||
              src.charCodeAt(keyEnd - 1) === 9)
          ) {
            keyEnd--;
          }
          e.emit(i, keyEnd, TokenKind.Property);
          e.emit(sep, sep + 1, TokenKind.Operator);
          let val = sep + 1;
          while (
            val < end &&
            (src.charCodeAt(val) === 32 || src.charCodeAt(val) === 9)
          )
            val++;
          if (val < end) {
            const vc = src.charCodeAt(val);
            if (vc === 34 || vc === 39) {
              e.emit(val, end, TokenKind.String);
            } else {
              const w = src.slice(val, end).trim();
              if (
                w === "true" ||
                w === "false" ||
                w === "yes" ||
                w === "no" ||
                w === "on" ||
                w === "off"
              ) {
                e.emit(val, val + w.length, TokenKind.Constant);
              } else if (looksLikeNumber(w)) {
                e.emit(val, val + w.length, TokenKind.Number);
              } else {
                e.emit(val, end, TokenKind.String);
              }
            }
          }
        }
      }
    }
    if (nl < 0) break;
    pos = end + 1;
  }
}

/** Returns the TOML grammar. */
export const toml: () => Grammar = /*@__PURE__*/ onceGrammar(
  () => new Grammar("toml", scanTOML),
);

/** Returns the INI / conf / dotenv grammar. */
export const ini: () => Grammar = /*@__PURE__*/ onceGrammar(
  () =>
    new Grammar("ini", scanINI, "conf", "cfg", "properties", "dotenv", "env"),
);
