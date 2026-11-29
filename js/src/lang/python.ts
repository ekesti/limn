import {
  emitCommentWithTodo,
  hasCallParen,
  isDigit,
  isIdentCont,
  isIdentStart,
  scanEscape,
  scanNumber,
} from "../cursor.js";
import { type Emitter, Grammar } from "../engine.js";
import { TokenKind } from "../token.js";
import type { WordTable } from "../wordtable.js";
import { buildWordTable, onceGrammar, tryPrefixIdent } from "./code.js";
import { scanStringDelim } from "./shared.js";

const PM_ROOT = 0;
const PM_AFTER_DOT = 1;
const PM_EXPR = 2;
const PM_NESTED_BRACE = 3;
const PM_TYPE_EXPECT = 4;
const PM_FSTR = 5;

interface PyMode {
  kind: number;
  quote: number;
  triple: boolean;
  escapes: boolean;
}

const PY_PLAIN_PUNCT = new Uint8Array(256);
for (const c of "{}()[],;:") {
  PY_PLAIN_PUNCT[c.charCodeAt(0)] = 1;
}

const PY_PLAIN_OPER = new Uint8Array(256);
for (const c of "+*/%&|^~!=<>?") {
  PY_PLAIN_OPER[c.charCodeAt(0)] = 1;
}

function emitPyIdent(
  src: string,
  start: number,
  end: number,
  words: WordTable,
  e: Emitter,
): boolean {
  let kind = words.lookupSpan(src, start, end);
  if (kind === TokenKind.Plain && hasCallParen(src, end)) {
    kind = TokenKind.Func;
  }
  if (kind !== TokenKind.Plain) {
    e.emit(start, end, kind);
  }
  return (
    kind === TokenKind.Keyword &&
    end - start === 5 &&
    src.startsWith("class", start)
  );
}

function isPyPrefixByte(ch: number): boolean {
  return (
    ch === 102 ||
    ch === 70 ||
    ch === 114 ||
    ch === 82 ||
    ch === 98 ||
    ch === 66 ||
    ch === 117 ||
    ch === 85
  );
}

function tryPyPrefixedStr(
  src: string,
  pos: number,
  e: Emitter,
): [number, PyMode | undefined] {
  const n = src.length;
  let p = pos;
  let isF = false;
  let isR = false;
  while (p < n && p < pos + 2 && isPyPrefixByte(src.charCodeAt(p))) {
    const ch = src.charCodeAt(p);
    if (ch === 102 || ch === 70) isF = true;
    else if (ch === 114 || ch === 82) isR = true;
    p++;
  }
  if (p >= n) return [0, undefined];
  const q = src.charCodeAt(p);
  if (q !== 34 && q !== 39) return [0, undefined];
  const triple =
    p + 2 < n && src.charCodeAt(p + 1) === q && src.charCodeAt(p + 2) === q;
  const bodyStart = triple ? p + 3 : p + 1;
  const closeDelim = triple ? src.slice(p, p + 3) : src[p];
  if (!isF) {
    return [
      scanStringDelim(src, pos, bodyStart, closeDelim, triple, isR, !isR, e),
      undefined,
    ];
  }
  e.emit(pos, bodyStart, TokenKind.String);
  return [bodyStart, { kind: PM_FSTR, quote: q, triple, escapes: !isR }];
}

function popPyMode(stack: PyMode[], sp: number): [number, PyMode] {
  if (sp > 0) {
    sp--;
    return [sp, stack[sp]];
  }
  return [0, { kind: PM_ROOT, quote: 0, triple: false, escapes: false }];
}

function scanPython(src: string, words: WordTable, e: Emitter): void {
  const n = src.length;
  if (n === 0) return;

  const stack = new Array<PyMode>(32);
  let sp = 0;
  let mode: PyMode = { kind: PM_ROOT, quote: 0, triple: false, escapes: false };
  stack[0] = mode;
  let i = 0;

  while (i < n && !e.stopped()) {
    if (mode.kind === PM_AFTER_DOT) {
      while (i < n) {
        const ch = src.charCodeAt(i);
        if (ch === 32 || ch === 9 || ch === 10 || ch === 13) i++;
        else break;
      }
      if (i < n && isIdentStart(src.charCodeAt(i))) {
        const start = i;
        i++;
        while (i < n && isIdentCont(src.charCodeAt(i))) i++;
        if (hasCallParen(src, i)) {
          e.emit(start, i, TokenKind.Func);
        }
      }
      [sp, mode] = popPyMode(stack, sp);
      continue;
    }

    if (mode.kind === PM_TYPE_EXPECT) {
      while (i < n) {
        const ch = src.charCodeAt(i);
        if (ch === 32 || ch === 9 || ch === 10 || ch === 13) i++;
        else break;
      }
      if (i < n && isIdentStart(src.charCodeAt(i))) {
        const start = i;
        i++;
        while (i < n && isIdentCont(src.charCodeAt(i))) i++;
        const lk = words.lookupSpan(src, start, i);
        if (lk === TokenKind.Keyword || lk === TokenKind.Constant) {
          e.emit(start, i, lk);
        } else {
          e.emit(start, i, TokenKind.Type);
        }
      }
      [sp, mode] = popPyMode(stack, sp);
      continue;
    }

    if (mode.kind === PM_FSTR) {
      const ch = src.charCodeAt(i);
      if (
        mode.triple &&
        i + 2 < n &&
        ch === mode.quote &&
        src.charCodeAt(i + 1) === mode.quote &&
        src.charCodeAt(i + 2) === mode.quote
      ) {
        e.emit(i, i + 3, TokenKind.String);
        i += 3;
        [sp, mode] = popPyMode(stack, sp);
        continue;
      }
      if (!mode.triple && ch === mode.quote) {
        e.emit(i, i + 1, TokenKind.String);
        i++;
        [sp, mode] = popPyMode(stack, sp);
        continue;
      }
      if (!mode.triple && ch === 10) {
        i++;
        [sp, mode] = popPyMode(stack, sp);
        continue;
      }
      if (
        (ch === 123 || ch === 125) &&
        i + 1 < n &&
        src.charCodeAt(i + 1) === ch
      ) {
        e.emit(i, i + 2, TokenKind.Escape);
        i += 2;
        continue;
      }
      if (ch === 123) {
        e.emit(i, i + 1, TokenKind.Keyword);
        i++;
        if (sp + 1 < stack.length) {
          sp++;
          mode = { kind: PM_EXPR, quote: 0, triple: false, escapes: false };
          stack[sp] = mode;
        }
        continue;
      }
      if (mode.escapes && ch === 92) {
        const escEnd = scanEscape(src, i);
        e.emit(i, escEnd, TokenKind.Escape);
        i = escEnd;
        continue;
      }
      const start = i;
      for (;;) {
        i++;
        if (i >= n) break;
        const b = src.charCodeAt(i);
        if (
          b === mode.quote ||
          (!mode.triple && b === 10) ||
          b === 123 ||
          b === 125
        )
          break;
        if (mode.escapes && b === 92) break;
      }
      e.emit(start, i, TokenKind.String);
      continue;
    }

    const ch = src.charCodeAt(i);
    if (ch === 123 && mode.kind !== PM_ROOT) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
      if (sp + 1 < stack.length) {
        sp++;
        mode = {
          kind: PM_NESTED_BRACE,
          quote: 0,
          triple: false,
          escapes: false,
        };
        stack[sp] = mode;
      }
    } else if (ch === 125 && mode.kind !== PM_ROOT) {
      e.emit(
        i,
        i + 1,
        mode.kind === PM_EXPR ? TokenKind.Keyword : TokenKind.Punctuation,
      );
      i++;
      [sp, mode] = popPyMode(stack, sp);
    } else if (ch === 32 || ch === 9 || ch === 10 || ch === 13) {
      i++;
      while (i < n) {
        const ws = src.charCodeAt(i);
        if (ws === 32 || ws === 9 || ws === 10 || ws === 13) i++;
        else break;
      }
    } else if (ch === 35) {
      const nl = src.indexOf("\n", i + 1);
      const end = nl >= 0 ? nl : n;
      emitCommentWithTodo(src, i, end, e);
      i = end;
    } else if (isPyPrefixByte(ch)) {
      const [next, pushed] = tryPyPrefixedStr(src, i, e);
      if (next > i) {
        i = next;
        if (pushed !== undefined && sp + 1 < stack.length) {
          sp++;
          mode = pushed;
          stack[sp] = mode;
        }
      } else {
        const start = i;
        i++;
        while (i < n && isIdentCont(src.charCodeAt(i))) i++;
        emitPyIdent(src, start, i, words, e);
      }
    } else if (ch === 34 || ch === 39) {
      if (
        i + 2 < n &&
        src.charCodeAt(i + 1) === ch &&
        src.charCodeAt(i + 2) === ch
      ) {
        i = scanStringDelim(
          src,
          i,
          i + 3,
          src.slice(i, i + 3),
          true,
          false,
          true,
          e,
        );
      } else {
        i = scanStringDelim(src, i, i + 1, src[i], false, false, true, e);
      }
    } else if (ch === 64) {
      const next = tryPrefixIdent(src, i, undefined, TokenKind.Variable, e);
      i = next > i ? next : i + 1;
    } else if (ch === 45 && i + 1 < n && src.charCodeAt(i + 1) === 62) {
      e.emit(i, i + 2, TokenKind.Operator);
      i += 2;
      if (sp + 1 < stack.length) {
        sp++;
        mode = {
          kind: PM_TYPE_EXPECT,
          quote: 0,
          triple: false,
          escapes: false,
        };
        stack[sp] = mode;
      }
    } else if (ch === 46) {
      if (i + 1 < n && isDigit(src.charCodeAt(i + 1))) {
        const end = scanNumber(src, i);
        e.emit(i, end, TokenKind.Number);
        i = end;
      } else if (
        i + 2 < n &&
        src.charCodeAt(i + 1) === 46 &&
        src.charCodeAt(i + 2) === 46
      ) {
        e.emit(i, i + 3, TokenKind.Punctuation);
        i += 3;
      } else if (i + 1 < n && src.charCodeAt(i + 1) === 46) {
        e.emit(i, i + 2, TokenKind.Punctuation);
        i += 2;
      } else {
        e.emit(i, i + 1, TokenKind.Punctuation);
        i++;
        if (sp + 1 < stack.length) {
          sp++;
          mode = {
            kind: PM_AFTER_DOT,
            quote: 0,
            triple: false,
            escapes: false,
          };
          stack[sp] = mode;
        }
      }
    } else if (isDigit(ch)) {
      const end = scanNumber(src, i);
      e.emit(i, end, TokenKind.Number);
      i = end;
    } else if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (i < n && isIdentCont(src.charCodeAt(i))) i++;
      if (emitPyIdent(src, start, i, words, e) && sp + 1 < stack.length) {
        sp++;
        mode = {
          kind: PM_TYPE_EXPECT,
          quote: 0,
          triple: false,
          escapes: false,
        };
        stack[sp] = mode;
      }
    } else if (ch < 256 && PY_PLAIN_PUNCT[ch] !== 0) {
      const start = i;
      i++;
      if (mode.kind === PM_ROOT) {
        while (
          i < n &&
          src.charCodeAt(i) < 256 &&
          PY_PLAIN_PUNCT[src.charCodeAt(i)] !== 0
        ) {
          i++;
        }
      } else {
        while (i < n) {
          const b = src.charCodeAt(i);
          if (b >= 256 || PY_PLAIN_PUNCT[b] === 0 || b === 123 || b === 125)
            break;
          i++;
        }
      }
      e.emit(start, i, TokenKind.Punctuation);
    } else if ((ch < 256 && PY_PLAIN_OPER[ch] !== 0) || ch === 45) {
      const start = i;
      i++;
      while (
        i < n &&
        src.charCodeAt(i) < 256 &&
        PY_PLAIN_OPER[src.charCodeAt(i)] !== 0
      ) {
        i++;
      }
      e.emit(start, i, TokenKind.Operator);
    } else {
      i++;
    }
  }
}

/** Returns the Python grammar. */
export const py: () => Grammar = /*@__PURE__*/ onceGrammar(() => {
  const words = buildWordTable(
    "and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return try while with yield",
    "bool bytearray bytes complex dict float frozenset int list memoryview object range set slice str tuple type",
    "True False None Ellipsis NotImplemented",
    false,
  );
  return new Grammar(
    "py",
    (src, e) => scanPython(src, words, e),
    "python",
    "python3",
  );
});
