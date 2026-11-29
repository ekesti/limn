import {
  Cursor,
  emitCommentWithTodo,
  isDigit,
  isIdentCont,
  isIdentStart,
} from "../cursor.js";
import { type Emitter, Grammar } from "../engine.js";
import { TokenKind, WordTable } from "../index.js";
import { onceGrammar } from "./code.js";

function scanBashDollar(src: string, pos: number, e: Emitter): number {
  const n = src.length;
  if (pos + 1 >= n) return pos + 1;
  const next = src.charCodeAt(pos + 1);
  if (next === 123) {
    const cur = new Cursor(src, pos + 2);
    cur.scanBalanced(123, 125, false);
    e.emit(pos, cur.pos, TokenKind.Variable);
    return cur.pos;
  }
  if (next === 40) {
    e.emit(pos, pos + 2, TokenKind.Punctuation);
    const cur = new Cursor(src, pos + 2);
    const closed = cur.scanBalanced(40, 41, true);
    const exprEnd = closed ? cur.pos - 1 : cur.pos;
    e.embed(src, pos + 2, exprEnd, bash(), TokenKind.Plain);
    if (closed) e.emit(exprEnd, cur.pos, TokenKind.Punctuation);
    return cur.pos;
  }
  let end = pos + 1;
  const b = src.charCodeAt(end);
  if (
    b === 63 ||
    b === 35 ||
    b === 64 ||
    b === 42 ||
    b === 36 ||
    b === 33 ||
    isDigit(b)
  ) {
    end++;
  } else {
    while (end < n && isIdentCont(src.charCodeAt(end))) end++;
  }
  if (end > pos + 1) {
    e.emit(pos, end, TokenKind.Variable);
    return end;
  }
  return pos + 1;
}

function scanBashDoubleString(src: string, start: number, e: Emitter): number {
  const n = src.length;
  let i = start + 1;
  let seg = start;
  while (i < n) {
    const ch = src.charCodeAt(i);
    if (ch === 34) {
      i++;
      e.emit(seg, i, TokenKind.String);
      return i;
    }
    if (ch === 92 && i + 1 < n) {
      if (i > seg) e.emit(seg, i, TokenKind.String);
      e.emit(i, i + 2, TokenKind.Escape);
      i += 2;
      seg = i;
      continue;
    }
    if (ch === 36 && i + 1 < n) {
      if (i > seg) e.emit(seg, i, TokenKind.String);
      i = scanBashDollar(src, i, e);
      seg = i;
      continue;
    }
    i++;
  }
  e.emit(seg, n, TokenKind.String);
  return n;
}

function scanBash(src: string, words: WordTable, e: Emitter): void {
  const n = src.length;
  let i = 0;
  while (i < n && !e.stopped()) {
    const ch = src.charCodeAt(i);
    if (ch === 32 || ch === 9 || ch === 10 || ch === 13) {
      i++;
    } else if (
      ch === 35 &&
      (i === 0 ||
        src.charCodeAt(i - 1) === 32 ||
        src.charCodeAt(i - 1) === 9 ||
        src.charCodeAt(i - 1) === 10 ||
        src.charCodeAt(i - 1) === 59)
    ) {
      const nl = src.indexOf("\n", i + 1);
      const end = nl >= 0 ? nl : n;
      emitCommentWithTodo(src, i, end, e);
      i = end;
    } else if (ch === 39) {
      const cur = new Cursor(src, i);
      cur.scanQuoted(39, true, true);
      e.emit(i, cur.pos, TokenKind.String);
      i = cur.pos;
    } else if (ch === 34) {
      i = scanBashDoubleString(src, i, e);
    } else if (ch === 36 && i + 1 < n && src.charCodeAt(i + 1) === 39) {
      const cur = new Cursor(src, i + 1);
      cur.scanQuoted(39, true, false);
      e.emit(i, cur.pos, TokenKind.String);
      i = cur.pos;
    } else if (ch === 36) {
      i = scanBashDollar(src, i, e);
    } else if (
      ch === 45 &&
      i + 1 < n &&
      (isIdentStart(src.charCodeAt(i + 1)) || src.charCodeAt(i + 1) === 45)
    ) {
      if (
        i === 0 ||
        src.charCodeAt(i - 1) === 32 ||
        src.charCodeAt(i - 1) === 9
      ) {
        const s = i;
        i++;
        while (
          i < n &&
          (isIdentCont(src.charCodeAt(i)) || src.charCodeAt(i) === 45)
        )
          i++;
        e.emit(s, i, TokenKind.Property);
        continue;
      }
      e.emit(i, i + 1, TokenKind.Operator);
      i++;
    } else if (
      ch === 124 ||
      ch === 38 ||
      ch === 62 ||
      ch === 60 ||
      ch === 61 ||
      ch === 33
    ) {
      const s = i;
      i++;
      while (i < n) {
        const b = src.charCodeAt(i);
        if (b === 124 || b === 38 || b === 62 || b === 60 || b === 61) i++;
        else break;
      }
      e.emit(s, i, TokenKind.Operator);
    } else if (
      ch === 40 ||
      ch === 41 ||
      ch === 123 ||
      ch === 125 ||
      ch === 91 ||
      ch === 93 ||
      ch === 59
    ) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
    } else if (
      isDigit(ch) &&
      (i === 0 ||
        src.charCodeAt(i - 1) === 32 ||
        src.charCodeAt(i - 1) === 9 ||
        src.charCodeAt(i - 1) === 61)
    ) {
      const s = i;
      while (i < n && isDigit(src.charCodeAt(i))) i++;
      if (i === n || !isIdentCont(src.charCodeAt(i))) {
        e.emit(s, i, TokenKind.Number);
      }
    } else if (isIdentStart(ch)) {
      const s = i;
      i++;
      while (
        i < n &&
        (isIdentCont(src.charCodeAt(i)) || src.charCodeAt(i) === 45)
      )
        i++;
      if (i < n && src.charCodeAt(i) === 61) {
        e.emit(s, i, TokenKind.Variable);
      } else {
        const kind = words.lookupSpan(src, s, i);
        if (kind !== TokenKind.Plain) e.emit(s, i, kind);
      }
    } else {
      i++;
    }
  }
}

function scanDocker(src: string, instrs: WordTable, e: Emitter): void {
  const n = src.length;
  let pos = 0;
  while (pos < n && !e.stopped()) {
    const nl = src.indexOf("\n", pos);
    let end = nl >= 0 ? nl : n;
    while (end < n && end > pos && src.charCodeAt(end - 1) === 92) {
      const nextNL = src.indexOf("\n", end + 1);
      if (nextNL < 0) {
        end = n;
        break;
      }
      end = nextNL;
    }

    let i = pos;
    while (i < end && (src.charCodeAt(i) === 32 || src.charCodeAt(i) === 9))
      i++;
    if (i < end) {
      if (src.charCodeAt(i) === 35) {
        emitCommentWithTodo(src, i, end, e);
      } else {
        const ws = i;
        while (i < end && isIdentCont(src.charCodeAt(i))) i++;
        if (instrs.lookupSpan(src, ws, i) === TokenKind.Keyword) {
          e.emit(ws, i, TokenKind.Keyword);
          while (
            i < end &&
            (src.charCodeAt(i) === 32 || src.charCodeAt(i) === 9)
          )
            i++;
          if (i < end) {
            e.embed(src, i, end, bash(), TokenKind.Plain);
          }
        }
      }
    }

    if (end >= n) break;
    pos = end + 1;
  }
}

function scanMake(src: string, dirs: WordTable, e: Emitter): void {
  const n = src.length;
  let pos = 0;
  while (pos < n && !e.stopped()) {
    const nl = src.indexOf("\n", pos);
    const end = nl >= 0 ? nl : n;
    if (pos < end) {
      if (src.charCodeAt(pos) === 9) {
        e.embed(src, pos + 1, end, bash(), TokenKind.Plain);
      } else {
        let i = pos;
        while (i < end && src.charCodeAt(i) === 32) i++;
        if (i < end && src.charCodeAt(i) === 35) {
          emitCommentWithTodo(src, i, end, e);
        } else if (i < end) {
          let ws = i;
          while (ws < end) {
            const b = src.charCodeAt(ws);
            if (isIdentCont(b) || b === 46 || b === 45) ws++;
            else break;
          }
          const w = src.slice(i, ws);
          if (dirs.lookup(w) === TokenKind.Keyword || w === ".PHONY") {
            e.emit(i, ws, TokenKind.Keyword);
          } else {
            const colon = src.indexOf(":", i);
            if (
              colon > i &&
              colon < end &&
              (colon + 1 >= end || src.charCodeAt(colon + 1) !== 61)
            ) {
              e.emit(i, colon, TokenKind.Section);
              e.emit(colon, colon + 1, TokenKind.Punctuation);
              ws = colon + 1;
            } else {
              ws = i;
            }
          }
          for (let k = ws; k < end; k++) {
            const ch = src.charCodeAt(k);
            if (ch === 35) {
              emitCommentWithTodo(src, k, end, e);
              break;
            }
            if (
              ch === 36 &&
              k + 1 < end &&
              (src.charCodeAt(k + 1) === 40 || src.charCodeAt(k + 1) === 123)
            ) {
              const open = src.charCodeAt(k + 1);
              const close = open === 123 ? 125 : 41;
              const cur = new Cursor(src.slice(0, end), k + 2);
              cur.scanBalanced(open, close, false);
              e.emit(k, cur.pos, TokenKind.Variable);
              k = cur.pos - 1;
            }
          }
        }
      }
    }
    if (nl < 0) break;
    pos = end + 1;
  }
}

/** Returns the Bash / Shell grammar. */
export const bash: () => Grammar = /*@__PURE__*/ onceGrammar(() => {
  const words = new WordTable(
    false,
    {
      kind: TokenKind.Keyword,
      words:
        "case coproc do done elif else esac exit export fi for function if in local readonly return select set then time until while",
    },
    {
      kind: TokenKind.Func,
      words:
        "alias awk basename cat cd chmod chown cp curl cut dirname echo env eval exec find grep head jq kill ls mkdir mv printf ps pwd rm sed sleep sort source tail tar tee test touch tr xargs",
    },
    { kind: TokenKind.Constant, words: "true false" },
  );
  return new Grammar(
    "bash",
    (src, e) => scanBash(src, words, e),
    "sh",
    "shell",
    "zsh",
    "fish",
    "console",
  );
});

/** Returns the Dockerfile grammar. */
export const docker: () => Grammar = /*@__PURE__*/ onceGrammar(() => {
  const instrs = new WordTable(true, {
    kind: TokenKind.Keyword,
    words:
      "add arg cmd copy entrypoint env expose from healthcheck label maintainer onbuild run shell stopsignal user volume workdir as",
  });
  return new Grammar(
    "docker",
    (src, e) => scanDocker(src, instrs, e),
    "dockerfile",
  );
});

/** Returns the Makefile grammar. */
export const make: () => Grammar = /*@__PURE__*/ onceGrammar(() => {
  const dirs = new WordTable(false, {
    kind: TokenKind.Keyword,
    words:
      "define endef else endif export ifdef ifeq ifndef ifneq include override sinclude unexport vpath",
  });
  return new Grammar(
    "make",
    (src, e) => scanMake(src, dirs, e),
    "makefile",
    "mk",
  );
});
