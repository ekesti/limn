import { isDigit } from "../cursor.js";
import { type Emitter, Grammar } from "../engine.js";
import { TokenKind } from "../token.js";
import { onceGrammar } from "./code.js";

function firstWord(s: string): string {
  let i = 0;
  while (i < s.length && (s.charCodeAt(i) === 32 || s.charCodeAt(i) === 9)) i++;
  const start = i;
  while (i < s.length) {
    const c = s.charCodeAt(i);
    if (c === 32 || c === 9 || c === 13) break;
    i++;
  }
  return s.slice(start, i);
}

function matchFenceOpen(
  src: string,
  pos: number,
): [
  fenceChar: number,
  fenceLen: number,
  infoStart: number,
  infoEnd: number,
  lineEnd: number,
] {
  const n = src.length;
  let i = pos;
  while (i < n && i < pos + 3 && src.charCodeAt(i) === 32) i++;
  if (i >= n) return [0, 0, 0, 0, 0];
  const fc = src.charCodeAt(i);
  if (fc !== 96 && fc !== 126) return [0, 0, 0, 0, 0];
  const start = i;
  while (i < n && src.charCodeAt(i) === fc) i++;
  if (i - start < 3) return [0, 0, 0, 0, 0];
  const nl = src.indexOf("\n", i);
  const le = nl >= 0 ? nl : n;
  if (fc === 96) {
    const bt = src.indexOf("`", i);
    if (bt >= 0 && bt < le) return [0, 0, 0, 0, 0];
  }
  return [fc, i - start, i, le, le];
}

function findFenceClose(
  src: string,
  start: number,
  fenceChar: number,
  minLen: number,
): [bodyEnd: number, closeStart: number, closeEnd: number] {
  const n = src.length;
  let pos = start;
  while (pos < n) {
    const nl = src.indexOf("\n", pos);
    const le = nl >= 0 ? nl : n;
    let i = pos;
    while (i < le && i < pos + 3 && src.charCodeAt(i) === 32) i++;
    let cnt = 0;
    while (i + cnt < le && src.charCodeAt(i + cnt) === fenceChar) cnt++;
    if (cnt >= minLen && src.slice(i + cnt, le).trim() === "") {
      return [pos, pos, le];
    }
    if (le === n) break;
    pos = le + 1;
  }
  return [n, n, n];
}

function isThematicBreak(src: string, start: number, end: number): boolean {
  if (end - start < 3) return false;
  const ch = src.charCodeAt(start);
  if (ch !== 45 && ch !== 42 && ch !== 95) return false;
  let count = 0;
  for (let i = start; i < end; i++) {
    const c = src.charCodeAt(i);
    if (c === ch) count++;
    else if (c !== 32 && c !== 9) return false;
  }
  return count >= 3;
}

function scanMarkdownLine(
  src: string,
  start: number,
  end: number,
  e: Emitter,
): void {
  let i = start;
  while (i < end && i < start + 3 && src.charCodeAt(i) === 32) i++;
  if (i >= end) return;

  if (src.charCodeAt(i) === 35) {
    let h = i;
    while (h < end && h < i + 6 && src.charCodeAt(h) === 35) h++;
    if (h === end || src.charCodeAt(h) === 32 || src.charCodeAt(h) === 9) {
      e.emit(i, end, TokenKind.Section);
      return;
    }
  }

  if (isThematicBreak(src, i, end)) {
    e.emit(i, end, TokenKind.Comment);
    return;
  }

  if (src.charCodeAt(i) === 62) {
    e.emit(i, end, TokenKind.Comment);
    return;
  }

  const first = src.charCodeAt(i);
  if (
    (first === 45 || first === 42 || first === 43) &&
    i + 1 < end &&
    src.charCodeAt(i + 1) === 32
  ) {
    e.emit(i, i + 1, TokenKind.Operator);
    i += 2;
  } else if (isDigit(first)) {
    let d = i;
    while (d < end && isDigit(src.charCodeAt(d))) d++;
    if (
      d + 1 < end &&
      (src.charCodeAt(d) === 46 || src.charCodeAt(d) === 41) &&
      src.charCodeAt(d + 1) === 32
    ) {
      e.emit(i, d + 1, TokenKind.Operator);
      i = d + 2;
    }
  }

  while (i < end && !e.stopped()) {
    const ch = src.charCodeAt(i);
    if (ch === 92) {
      if (i + 1 < end) {
        e.emit(i, i + 2, TokenKind.Escape);
        i += 2;
      } else {
        i++;
      }
    } else if (ch === 96) {
      let ticks = 0;
      while (i + ticks < end && src.charCodeAt(i + ticks) === 96) ticks++;
      const closeSeq = src.slice(i, i + ticks);
      const idx = src.indexOf(closeSeq, i + ticks);
      if (idx >= 0 && idx + ticks <= end) {
        const ce = idx + ticks;
        e.emit(i, ce, TokenKind.String);
        i = ce;
      } else if (i + ticks < end) {
        e.emit(i, end, TokenKind.String);
        i = end;
      } else {
        i += ticks;
      }
    } else if (ch === 42) {
      if (i + 1 < end && src.charCodeAt(i + 1) === 42) {
        const idx = src.indexOf("**", i + 2);
        if (idx > i + 2 && idx + 2 <= end) {
          e.emit(i, idx + 2, TokenKind.Keyword);
          i = idx + 2;
          continue;
        }
        if (i + 2 < end) {
          const next = src.charCodeAt(i + 2);
          if (next !== 32 && next !== 9 && next !== 42) {
            e.emit(i, end, TokenKind.Keyword);
            i = end;
            continue;
          }
        }
      }
      const idx = src.indexOf("*", i + 1);
      if (idx > i + 1 && idx + 1 <= end) {
        e.emit(i, idx + 1, TokenKind.Type);
        i = idx + 1;
        continue;
      }
      i++;
    } else if (ch === 126) {
      if (i + 1 < end && src.charCodeAt(i + 1) === 126) {
        const idx = src.indexOf("~~", i + 2);
        if (idx > i + 2 && idx + 2 <= end) {
          e.emit(i, idx + 2, TokenKind.Deleted);
          i = idx + 2;
          continue;
        }
        if (i + 2 < end) {
          const next = src.charCodeAt(i + 2);
          if (next !== 32 && next !== 9 && next !== 126) {
            e.emit(i, end, TokenKind.Deleted);
            i = end;
            continue;
          }
        }
      }
      i++;
    } else if (ch === 91) {
      const rb = src.indexOf("]", i + 1);
      if (
        rb >= 0 &&
        rb < end &&
        rb + 1 < end &&
        src.charCodeAt(rb + 1) === 40
      ) {
        const rp = src.indexOf(")", rb + 2);
        if (rp >= 0 && rp < end) {
          e.emit(i, rb + 1, TokenKind.Func);
          e.emit(rb + 1, rb + 2, TokenKind.Punctuation);
          e.emit(rb + 2, rp, TokenKind.String);
          e.emit(rp, rp + 1, TokenKind.Punctuation);
          i = rp + 1;
          continue;
        }
        e.emit(i, rb + 1, TokenKind.Func);
        e.emit(rb + 1, rb + 2, TokenKind.Punctuation);
        if (rb + 2 < end) e.emit(rb + 2, end, TokenKind.String);
        i = end;
        continue;
      }
      i++;
    } else {
      i++;
    }
  }
}

function scanMarkdown(src: string, e: Emitter): void {
  const n = src.length;
  let pos = 0;
  while (pos < n && !e.stopped()) {
    const [fenceChar, fenceLen, infoStart, infoEnd, lineEnd] = matchFenceOpen(
      src,
      pos,
    );
    if (fenceLen >= 3) {
      e.emit(pos, infoStart, TokenKind.Keyword);
      const langName = firstWord(src.slice(infoStart, infoEnd));
      if (infoEnd > infoStart) e.emit(infoStart, infoEnd, TokenKind.Type);

      let bodyStart = lineEnd;
      if (bodyStart < n && src.charCodeAt(bodyStart) === 10) bodyStart++;
      const [bodyEnd, closeStart, closeEnd] = findFenceClose(
        src,
        bodyStart,
        fenceChar,
        fenceLen,
      );
      if (bodyEnd > bodyStart) {
        if (langName !== "") {
          e.embed(src, bodyStart, bodyEnd, e.lookup(langName), TokenKind.Plain);
        } else {
          e.emit(bodyStart, bodyEnd, TokenKind.Plain);
        }
      }
      if (closeEnd > closeStart) {
        e.emit(closeStart, closeEnd, TokenKind.Keyword);
        pos = closeEnd;
      } else {
        pos = n;
      }
      if (pos < n && src.charCodeAt(pos) === 10) pos++;
      continue;
    }

    const nl = src.indexOf("\n", pos);
    const le = nl >= 0 ? nl : n;
    scanMarkdownLine(src, pos, le, e);
    if (nl < 0) break;
    pos = le + 1;
  }
}

/** Returns the Markdown grammar (including fenced code block embedding). */
export const md: () => Grammar = /*@__PURE__*/ onceGrammar(
  () => new Grammar("md", scanMarkdown, "markdown"),
);
