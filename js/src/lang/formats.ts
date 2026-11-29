import { isDigit } from "../cursor.js";
import { type Emitter, Grammar } from "../engine.js";
import { TokenKind } from "../token.js";
import { onceGrammar } from "./code.js";

function scanDiff(src: string, e: Emitter): void {
  const n = src.length;
  let pos = 0;
  while (pos < n && !e.stopped()) {
    const nl = src.indexOf("\n", pos);
    const end = nl >= 0 ? nl : n;
    if (
      src.startsWith("diff ", pos) ||
      src.startsWith("index ", pos) ||
      src.startsWith("--- ", pos) ||
      src.startsWith("+++ ", pos)
    ) {
      e.emit(pos, end, TokenKind.Section);
    } else if (src.startsWith("@@ ", pos)) {
      const at = src.indexOf(" @@", pos + 3);
      if (at >= 0 && at + 3 <= end) {
        const markerEnd = at + 3;
        e.emit(pos, markerEnd, TokenKind.Keyword);
        if (markerEnd < end) e.emit(markerEnd, end, TokenKind.Comment);
      } else {
        e.emit(pos, end, TokenKind.Keyword);
      }
    } else if (pos < end && src.charCodeAt(pos) === 43) {
      e.emit(pos, end, TokenKind.Inserted);
    } else if (pos < end && src.charCodeAt(pos) === 45) {
      e.emit(pos, end, TokenKind.Deleted);
    }
    if (nl < 0) break;
    pos = end + 1;
  }
}

function scanHTTP(src: string, e: Emitter): void {
  const n = src.length;
  let pos = 0;
  let firstLine = true;
  while (pos < n && !e.stopped()) {
    const nl = src.indexOf("\n", pos);
    const end = nl >= 0 ? nl : n;
    const lineEmpty =
      end === pos || (end === pos + 1 && src.charCodeAt(pos) === 13);
    if (lineEmpty && !firstLine) {
      if (nl >= 0 && end + 1 < n) {
        const bodyStart = end + 1;
        const trimmed = src.slice(bodyStart).trim();
        if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
          e.embed(src, bodyStart, n, e.lookup("json"), TokenKind.Plain);
        } else if (
          trimmed.startsWith("<!DOCTYPE") ||
          trimmed.startsWith("<html")
        ) {
          e.embed(src, bodyStart, n, e.lookup("html"), TokenKind.Plain);
        } else if (trimmed.startsWith("<")) {
          e.embed(src, bodyStart, n, e.lookup("xml"), TokenKind.Plain);
        }
      }
      return;
    }
    if (firstLine) {
      firstLine = false;
      const sp = src.indexOf(" ", pos);
      if (sp > pos && sp < end) {
        e.emit(pos, sp, TokenKind.Keyword);
        const rest = sp + 1;
        const sp2 = src.indexOf(" ", rest);
        if (sp2 > rest && sp2 < end) {
          e.emit(rest, sp2, TokenKind.String);
          e.emit(sp2 + 1, end, TokenKind.Constant);
        } else if (rest < end) {
          e.emit(rest, end, TokenKind.String);
        }
      }
    } else {
      const colon = src.indexOf(":", pos);
      if (colon > pos && colon < end) {
        e.emit(pos, colon, TokenKind.Property);
        e.emit(colon, colon + 1, TokenKind.Operator);
        let v = colon + 1;
        while (v < end && (src.charCodeAt(v) === 32 || src.charCodeAt(v) === 9))
          v++;
        if (v < end) e.emit(v, end, TokenKind.String);
      }
    }
    if (nl < 0) break;
    pos = end + 1;
  }
}

function scanRegex(src: string, e: Emitter): void {
  const n = src.length;
  let i = 0;
  while (i < n && !e.stopped()) {
    const ch = src.charCodeAt(i);
    if (ch === 92) {
      if (i + 1 < n) {
        e.emit(i, i + 2, TokenKind.Escape);
        i += 2;
      } else {
        i++;
      }
    } else if (ch === 91) {
      const s = i;
      i++;
      if (i < n && src.charCodeAt(i) === 94) i++;
      if (i < n && src.charCodeAt(i) === 93) i++;
      while (i < n && src.charCodeAt(i) !== 93) {
        if (src.charCodeAt(i) === 92 && i + 1 < n) {
          i += 2;
          continue;
        }
        i++;
      }
      if (i < n && src.charCodeAt(i) === 93) i++;
      e.emit(s, i, TokenKind.Type);
    } else if (ch === 40 || ch === 41 || ch === 124) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
    } else if (ch === 42 || ch === 43 || ch === 63 || ch === 94 || ch === 36) {
      e.emit(i, i + 1, TokenKind.Operator);
      i++;
    } else if (ch === 123) {
      const s = i;
      i++;
      while (i < n && (isDigit(src.charCodeAt(i)) || src.charCodeAt(i) === 44))
        i++;
      if (i < n && src.charCodeAt(i) === 125) {
        e.emit(s, i + 1, TokenKind.Operator);
        i++;
      }
    } else {
      i++;
    }
  }
}

/** Returns the unified diff / patch grammar. */
export const diff: () => Grammar = /*@__PURE__*/ onceGrammar(
  () => new Grammar("diff", scanDiff, "patch"),
);

/** Returns the HTTP request/response grammar (with JSON/XML/HTML body embedding). */
export const http: () => Grammar = /*@__PURE__*/ onceGrammar(
  () => new Grammar("http", scanHTTP),
);

/** Returns the regular expression grammar. */
export const regex: () => Grammar = /*@__PURE__*/ onceGrammar(
  () => new Grammar("regex", scanRegex, "regexp"),
);

/** Returns the plain-text fallback grammar. */
export const plain: () => Grammar = /*@__PURE__*/ onceGrammar(
  () => new Grammar("plain", () => {}, "text", "txt"),
);
