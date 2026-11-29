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

const BASH_CMD = 0;
const BASH_ASSIGN = 1;
const BASH_ARG = 2;

function isBashMetaOrSpace(b: number): boolean {
  return (
    b === 32 ||
    b === 9 ||
    b === 10 ||
    b === 13 ||
    b === 59 ||
    b === 124 ||
    b === 38 ||
    b === 60 ||
    b === 62 ||
    b === 40 ||
    b === 41 ||
    b === 123 ||
    b === 125 ||
    b === 34 ||
    b === 39 ||
    b === 35 ||
    b === 61
  );
}

function isBashCmdIntroKeyword(w: string): boolean {
  return (
    w === "if" ||
    w === "elif" ||
    w === "else" ||
    w === "then" ||
    w === "while" ||
    w === "until" ||
    w === "do" ||
    w === "time" ||
    w === "coproc"
  );
}

function isBashExpectInKeyword(w: string): boolean {
  return w === "for" || w === "case" || w === "select";
}

function scanBashDollar(
  src: string,
  pos: number,
  makeMode: boolean,
  e: Emitter,
): number {
  const n = src.length;
  if (pos + 1 >= n) return pos + 1;
  const next = src.charCodeAt(pos + 1);
  if (makeMode) {
    if (next === 36) {
      if (pos + 2 < n) {
        const c = src.charCodeAt(pos + 2);
        if (
          c === 40 ||
          c === 123 ||
          isIdentStart(c) ||
          isDigit(c) ||
          c === 63 ||
          c === 35 ||
          c === 64 ||
          c === 42 ||
          c === 36 ||
          c === 33
        ) {
          return scanBashDollar(src, pos + 1, false, e);
        }
        if (c === 45) {
          e.emit(pos + 1, pos + 3, TokenKind.Variable);
          return pos + 3;
        }
      }
      return pos + 2;
    }
    if (next === 40 || next === 123) {
      const close = next === 123 ? 125 : 41;
      const cur = new Cursor(src, pos + 2);
      cur.scanBalanced(next, close, false);
      e.emit(pos, cur.pos, TokenKind.Variable);
      return cur.pos;
    }
    if (next === 60 || next === 94 || next === 43 || next === 124) {
      e.emit(pos, pos + 2, TokenKind.Variable);
      return pos + 2;
    }
  }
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

function scanBashDoubleString(
  src: string,
  start: number,
  makeMode: boolean,
  e: Emitter,
): number {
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
      i = scanBashDollar(src, i, makeMode, e);
      seg = i;
      continue;
    }
    i++;
  }
  e.emit(seg, n, TokenKind.String);
  return n;
}

function scanBash(
  src: string,
  words: WordTable,
  startCmd: boolean,
  makeMode: boolean,
  e: Emitter,
): void {
  const n = src.length;
  let state = startCmd ? BASH_CMD : BASH_ARG;
  let expectIn = false;
  let inTest = false;
  let i = 0;
  while (i < n && !e.stopped()) {
    const ch = src.charCodeAt(i);
    if (ch === 32 || ch === 9 || ch === 13) {
      if (state === BASH_ASSIGN) state = BASH_CMD;
      i++;
    } else if (ch === 10) {
      state = BASH_CMD;
      expectIn = false;
      inTest = false;
      i++;
    } else if (
      ch === 92 &&
      i + 1 < n &&
      (src.charCodeAt(i + 1) === 10 ||
        (src.charCodeAt(i + 1) === 13 &&
          i + 2 < n &&
          src.charCodeAt(i + 2) === 10))
    ) {
      if (state === BASH_ASSIGN) state = BASH_CMD;
      i += src.charCodeAt(i + 1) === 13 ? 3 : 2;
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
      if (state === BASH_CMD) state = BASH_ARG;
      i = cur.pos;
    } else if (ch === 34) {
      i = scanBashDoubleString(src, i, makeMode, e);
      if (state === BASH_CMD) state = BASH_ARG;
    } else if (ch === 36 && i + 1 < n && src.charCodeAt(i + 1) === 39) {
      const cur = new Cursor(src, i + 1);
      cur.scanQuoted(39, true, false);
      e.emit(i, cur.pos, TokenKind.String);
      if (state === BASH_CMD) state = BASH_ARG;
      i = cur.pos;
    } else if (ch === 36) {
      i = scanBashDollar(src, i, makeMode, e);
      if (state === BASH_CMD) state = BASH_ARG;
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
        if (state === BASH_CMD) state = BASH_ARG;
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
      if (ch === 61) {
        while (i < n && src.charCodeAt(i) === 61) i++;
      } else {
        while (i < n) {
          const b = src.charCodeAt(i);
          if (b === 124 || b === 38 || b === 62 || b === 60 || b === 61) i++;
          else break;
        }
      }
      e.emit(s, i, TokenKind.Operator);
      if ((ch === 124 || ch === 38) && !inTest) {
        state = BASH_CMD;
        expectIn = false;
      } else if (ch === 33 && i === s + 1 && state === BASH_CMD) {
        // Pipeline negation `! cmd` preserves command position.
      } else if (ch === 62 || ch === 60) {
        state = BASH_ARG;
      }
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
      if (ch === 59) {
        state = BASH_CMD;
        expectIn = false;
        inTest = false;
      } else if (ch === 123) {
        state = BASH_CMD;
        expectIn = false;
      } else if (ch === 91) {
        if (state === BASH_CMD) inTest = true;
        state = BASH_ARG;
      } else if (ch === 93) {
        inTest = false;
        state = BASH_ARG;
      } else if (ch === 40) {
        if (state !== BASH_CMD) state = BASH_ARG;
      } else {
        state = BASH_ARG;
      }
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
        if (state === BASH_CMD) state = BASH_ARG;
      }
    } else if (state === BASH_CMD && (ch === 46 || ch === 47)) {
      const s = i;
      i++;
      while (i < n && !isBashMetaOrSpace(src.charCodeAt(i))) i++;
      e.emit(s, i, TokenKind.Func);
      state = BASH_ARG;
    } else if (isIdentStart(ch)) {
      const s = i;
      let hasHyphen = false;
      i++;
      while (
        i < n &&
        (isIdentCont(src.charCodeAt(i)) || src.charCodeAt(i) === 45)
      ) {
        if (src.charCodeAt(i) === 45) hasHyphen = true;
        i++;
      }
      if (!hasHyphen && i < n && src.charCodeAt(i) === 61) {
        e.emit(s, i, TokenKind.Variable);
        if (state === BASH_CMD) state = BASH_ASSIGN;
      } else if (state === BASH_CMD) {
        if (
          i < n &&
          (src.charCodeAt(i) === 47 || src.charCodeAt(i) === 46)
        ) {
          while (i < n && !isBashMetaOrSpace(src.charCodeAt(i))) i++;
          e.emit(s, i, TokenKind.Func);
          state = BASH_ARG;
        } else {
          const w = src.slice(s, i);
          const kind = words.lookup(w);
          if (kind === TokenKind.Keyword) {
            e.emit(s, i, TokenKind.Keyword);
            if (isBashCmdIntroKeyword(w)) {
              state = BASH_CMD;
            } else if (isBashExpectInKeyword(w)) {
              state = BASH_ARG;
              expectIn = true;
            } else {
              state = BASH_ARG;
            }
          } else if (kind === TokenKind.Constant) {
            e.emit(s, i, TokenKind.Constant);
            state = BASH_ARG;
          } else if (kind === TokenKind.Func) {
            e.emit(s, i, TokenKind.Func);
          } else {
            e.emit(s, i, TokenKind.Func);
            state = BASH_ARG;
          }
        }
      } else {
        const w = src.slice(s, i);
        if (expectIn && w === "in") {
          e.emit(s, i, TokenKind.Keyword);
          expectIn = false;
        } else if (
          (w === "true" || w === "false") &&
          (s === 0 ||
            src.charCodeAt(s - 1) === 32 ||
            src.charCodeAt(s - 1) === 9 ||
            src.charCodeAt(s - 1) === 61) &&
          (i === n || isBashMetaOrSpace(src.charCodeAt(i)))
        ) {
          e.emit(s, i, TokenKind.Constant);
        }
      }
    } else {
      if (state === BASH_CMD && ch !== 64 && ch !== 92) state = BASH_ARG;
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
          const instr = src.slice(ws, i).toLowerCase();
          e.emit(ws, i, TokenKind.Keyword);
          while (
            i < end &&
            (src.charCodeAt(i) === 32 || src.charCodeAt(i) === 9)
          )
            i++;
          if (i < end) {
            const sub =
              instr === "run" || instr === "cmd" || instr === "entrypoint"
                ? bash()
                : bashArgs();
            e.embed(src, i, end, sub, TokenKind.Plain);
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
        e.embed(src, pos + 1, end, bashMake(), TokenKind.Plain);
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

function makeBashWordTable(): WordTable {
  return new WordTable(
    false,
    {
      kind: TokenKind.Keyword,
      words:
        "break case continue coproc declare do done elif else esac exit export fi for function if in local readonly return select set then time typeset unset until while",
    },
    {
      kind: TokenKind.Func,
      words: "builtin command doas env exec nohup sudo",
    },
    { kind: TokenKind.Constant, words: "true false" },
  );
}

const bashArgs: () => Grammar = /*@__PURE__*/ onceGrammar(() => {
  const words = makeBashWordTable();
  return new Grammar("bash", (src, e) => scanBash(src, words, false, false, e));
});

const bashMake: () => Grammar = /*@__PURE__*/ onceGrammar(() => {
  const words = makeBashWordTable();
  return new Grammar("bash", (src, e) => scanBash(src, words, true, true, e));
});

/** Returns the Bash / Shell grammar. */
export const bash: () => Grammar = /*@__PURE__*/ onceGrammar(() => {
  const words = makeBashWordTable();
  return new Grammar(
    "bash",
    (src, e) => scanBash(src, words, true, false, e),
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
