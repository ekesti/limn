import {
  Cursor,
  emitCommentWithTodo,
  isDigit,
  isIdentCont,
  isIdentStart,
  scanEscape,
  scanNumber,
} from "../cursor.js";
import { type Emitter, Grammar } from "../engine.js";
import { TokenKind } from "../token.js";
import type { WordTable } from "../wordtable.js";
import { buildWordTable, onceGrammar } from "./code.js";
import { trySlashRegex } from "./formats.js";
import { scanStringDelim } from "./shared.js";

const JS_KEYWORDS =
  "as async await break case catch class const continue debugger default delete do else enum export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield";
const TS_KEYWORDS =
  JS_KEYWORDS +
  " abstract asserts declare implements infer interface is keyof module namespace override private protected public readonly satisfies type using";
const TS_TYPES =
  "any bigint boolean never number object string symbol unknown void";
const JS_CONSTS = "true false null undefined NaN Infinity";

const JM_EXPR = 0;
const JM_VAL = 1;
const JM_AFTER_DOT = 2;
const JM_OBJ_KEY = 3;
const JM_OBJ_EXPR = 4;
const JM_OBJ_VAL = 5;
const JM_SWITCH_HEAD = 6;
const JM_SWITCH_EXPR = 7;
const JM_SWITCH_VAL = 8;
const JM_TEMPLATE = 9;
const JM_TPL_EXPR = 10;
const JM_TPL_VAL = 11;
const JM_TYPE_NAME = 12;

function isExprMode(m: number): boolean {
  return (
    m === JM_EXPR ||
    m === JM_OBJ_KEY ||
    m === JM_OBJ_EXPR ||
    m === JM_SWITCH_EXPR ||
    m === JM_TPL_EXPR
  );
}

function exprPair(m: number): number {
  if (m === JM_OBJ_KEY || m === JM_OBJ_EXPR || m === JM_OBJ_VAL)
    return JM_OBJ_EXPR;
  if (m === JM_SWITCH_EXPR || m === JM_SWITCH_VAL) return JM_SWITCH_EXPR;
  if (m === JM_TPL_EXPR || m === JM_TPL_VAL) return JM_TPL_EXPR;
  return JM_EXPR;
}

function valPair(m: number): number {
  if (m === JM_OBJ_KEY || m === JM_OBJ_EXPR || m === JM_OBJ_VAL)
    return JM_OBJ_VAL;
  if (m === JM_SWITCH_EXPR || m === JM_SWITCH_VAL) return JM_SWITCH_VAL;
  if (m === JM_TPL_EXPR || m === JM_TPL_VAL) return JM_TPL_VAL;
  return JM_VAL;
}

const JD_OTHER = 0;
const JD_SPACE = 1;
const JD_IDENT = 2;
const JD_DIGIT = 3;
const JD_QUOTE = 4;
const JD_BACKTICK = 5;
const JD_SLASH = 6;
const JD_DOT = 7;
const JD_OPEN_GROUP = 8;
const JD_OPEN_BRACE = 9;
const JD_MODE_PUNCT = 10;
const JD_EQ = 11;
const JD_PLUS = 12;
const JD_MINUS = 13;
const JD_AT = 14;
const JD_LT = 15;
const JD_OPER = 16;

const JS_DISPATCH = (() => {
  const t = new Uint8Array(256);
  for (let b = 0; b < 256; b++) {
    if (isIdentStart(b) || b === 36) t[b] = JD_IDENT;
    else if (isDigit(b)) t[b] = JD_DIGIT;
  }
  for (const b of [32, 9, 10, 13]) t[b] = JD_SPACE;
  t[34] = JD_QUOTE;
  t[39] = JD_QUOTE;
  t[96] = JD_BACKTICK;
  t[47] = JD_SLASH;
  t[46] = JD_DOT;
  t[40] = JD_OPEN_GROUP;
  t[91] = JD_OPEN_GROUP;
  t[123] = JD_OPEN_BRACE;
  for (const c of ")]},;:") t[c.charCodeAt(0)] = JD_MODE_PUNCT;
  t[61] = JD_EQ;
  t[43] = JD_PLUS;
  t[45] = JD_MINUS;
  t[64] = JD_AT;
  t[60] = JD_LT;
  for (const c of "*%&|^~!>?") t[c.charCodeAt(0)] = JD_OPER;
  return t;
})();

function isJSIdentStart(c: number): boolean {
  return isIdentStart(c) || c === 36;
}

function isJSIdentCont(c: number): boolean {
  return isIdentCont(c) || c === 36;
}

function isJSPlainPunct(m: number, c: number): boolean {
  if (c === 58) return m !== JM_OBJ_KEY;
  if (c === 44 || c === 59) {
    return (
      m === JM_EXPR ||
      m === JM_VAL ||
      m === JM_SWITCH_EXPR ||
      m === JM_SWITCH_VAL ||
      m === JM_TPL_EXPR ||
      m === JM_TPL_VAL
    );
  }
  if (c === 41 || c === 93) return m !== JM_EXPR && m !== JM_VAL;
  return false;
}

function isJSPlainOper(jsx: boolean, c: number): boolean {
  if (
    c === 42 ||
    c === 37 ||
    c === 38 ||
    c === 124 ||
    c === 94 ||
    c === 126 ||
    c === 33 ||
    c === 62 ||
    c === 63
  ) {
    return true;
  }
  return c === 60 ? !jsx : false;
}

function scanJSComment(src: string, i: number, n: number, e: Emitter): number {
  if (i + 1 >= n || src.charCodeAt(i) !== 47) return -1;
  const next = src.charCodeAt(i + 1);
  if (next === 47) {
    const nl = src.indexOf("\n", i + 2);
    const end = nl >= 0 ? nl : n;
    emitCommentWithTodo(src, i, end, e);
    return end;
  }
  if (next === 42) {
    const cur = new Cursor(src, i + 2);
    cur.scanUntil("*/");
    emitCommentWithTodo(src, i, cur.pos, e);
    return cur.pos;
  }
  return -1;
}

function scanJS(
  src: string,
  words: WordTable,
  typed: boolean,
  jsx: boolean,
  self: Grammar,
  e: Emitter,
): void {
  const n = src.length;
  if (n === 0) return;

  const stack = new Uint8Array(64);
  let sp = 0;
  let mode = JM_EXPR;
  stack[0] = mode;
  let i = 0;

  const pop = (): number => {
    if (sp > 0) {
      sp--;
      return stack[sp];
    }
    return JM_EXPR;
  };
  const swap = (target: number): number => {
    stack[sp] = target;
    return target;
  };
  const push = (cur: number, target: number): number => {
    if (sp + 1 < stack.length) {
      sp++;
      stack[sp] = target;
      return target;
    }
    return cur;
  };
  const swapPush = (retState: number, target: number): number => {
    stack[sp] = retState;
    if (sp + 1 < stack.length) {
      sp++;
      stack[sp] = target;
      return target;
    }
    return retState;
  };

  while (i < n && !e.stopped()) {
    if (mode === JM_AFTER_DOT) {
      while (i < n) {
        const ch = src.charCodeAt(i);
        if (ch === 32 || ch === 9 || ch === 10 || ch === 13) i++;
        else break;
      }
      const cmnt = scanJSComment(src, i, n, e);
      if (cmnt >= 0) {
        i = cmnt;
        continue;
      }
      if (i < n && isJSIdentStart(src.charCodeAt(i))) {
        const start = i;
        i++;
        while (i < n && isJSIdentCont(src.charCodeAt(i))) i++;
        if (hasJSCallParen(src, i) || isJSFuncRHS(src, i)) {
          e.emit(start, i, TokenKind.Func);
        }
      }
      mode = pop();
      continue;
    }

    if (mode === JM_TYPE_NAME) {
      while (i < n) {
        const ch = src.charCodeAt(i);
        if (ch === 32 || ch === 9 || ch === 10 || ch === 13) i++;
        else break;
      }
      if (i < n && isJSIdentStart(src.charCodeAt(i))) {
        const start = i;
        i++;
        while (i < n && isJSIdentCont(src.charCodeAt(i))) i++;
        const lk = words.lookupSpan(src, start, i);
        if (lk === TokenKind.Keyword || lk === TokenKind.Constant) {
          e.emit(start, i, lk);
        } else {
          e.emit(start, i, TokenKind.Type);
        }
      }
      mode = pop();
      continue;
    }

    if (mode === JM_SWITCH_HEAD) {
      while (i < n) {
        const ch = src.charCodeAt(i);
        if (ch === 32 || ch === 9 || ch === 10 || ch === 13) i++;
        else break;
      }
      if (i >= n) return;
      const cmnt = scanJSComment(src, i, n, e);
      if (cmnt >= 0) {
        i = cmnt;
        continue;
      }
      const ch = src.charCodeAt(i);
      if (ch === 40) {
        e.emit(i, i + 1, TokenKind.Punctuation);
        i++;
        mode = push(mode, JM_EXPR);
        continue;
      }
      if (ch === 123) {
        e.emit(i, i + 1, TokenKind.Punctuation);
        i++;
        mode = swap(JM_SWITCH_EXPR);
        continue;
      }
      mode = pop();
      continue;
    }

    if (mode === JM_TEMPLATE) {
      const ch = src.charCodeAt(i);
      if (ch === 96) {
        e.emit(i, i + 1, TokenKind.String);
        i++;
        mode = pop();
        continue;
      }
      if (ch === 36 && i + 1 < n && src.charCodeAt(i + 1) === 123) {
        e.emit(i, i + 2, TokenKind.Keyword);
        i += 2;
        mode = push(mode, JM_TPL_EXPR);
        continue;
      }
      if (ch === 92) {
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
        if (b === 96 || b === 36 || b === 92) break;
      }
      e.emit(start, i, TokenKind.String);
      continue;
    }

    const ch = src.charCodeAt(i);
    const exprState = exprPair(mode);
    const valState = valPair(mode);
    const isExpr = isExprMode(mode);

    const emitPunct = (): void => {
      const start = i;
      i++;
      while (i < n && isJSPlainPunct(mode, src.charCodeAt(i))) i++;
      e.emit(start, i, TokenKind.Punctuation);
      mode = swap(exprState);
    };

    const emitOper = (): void => {
      const start = i;
      i++;
      while (i < n && isJSPlainOper(jsx, src.charCodeAt(i))) i++;
      e.emit(start, i, TokenKind.Operator);
      mode = swap(exprState);
    };

    const dc = ch < 256 ? JS_DISPATCH[ch] : JD_IDENT;
    if (dc === JD_SPACE) {
      i++;
      while (i < n) {
        const ws = src.charCodeAt(i);
        if (ws === 32 || ws === 9 || ws === 10 || ws === 13) i++;
        else break;
      }
    } else if (dc === JD_IDENT) {
      const start = i;
      i++;
      while (i < n && isJSIdentCont(src.charCodeAt(i))) i++;
      const w = src.slice(start, i);
      if (mode === JM_OBJ_KEY) {
        if (hasJSPropColon(src, i)) continue;
        const kwKind = words.lookup(w);
        if (kwKind === TokenKind.Keyword && w === "switch") {
          e.emit(start, i, TokenKind.Keyword);
          mode = push(mode, JM_SWITCH_HEAD);
          continue;
        }
        if (
          (kwKind === TokenKind.Plain || !isJSControlFlowWithParen(w)) &&
          hasJSCallParen(src, i)
        ) {
          e.emit(start, i, TokenKind.Func);
          mode = swap(valState);
          continue;
        }
      }

      let kind = words.lookup(w);
      if (kind === TokenKind.Keyword) {
        e.emit(start, i, TokenKind.Keyword);
        if (w === "switch") {
          mode = push(mode, JM_SWITCH_HEAD);
          continue;
        }
        if (
          w === "class" ||
          w === "enum" ||
          w === "extends" ||
          w === "implements" ||
          w === "new" ||
          w === "instanceof"
        ) {
          mode = push(mode, JM_TYPE_NAME);
          continue;
        }
        if (
          typed &&
          (w === "interface" || w === "type" || w === "as" || w === "satisfies")
        ) {
          mode = push(mode, JM_TYPE_NAME);
          continue;
        }
        mode = swap(canJSKeywordPrecedeRegex(w) ? exprState : valState);
        continue;
      }
      if (
        kind === TokenKind.Plain &&
        (hasJSCallParen(src, i) || isJSFuncRHS(src, i))
      ) {
        kind = TokenKind.Func;
      }
      if (kind !== TokenKind.Plain) {
        e.emit(start, i, kind);
      }
      mode = swap(valState);
    } else if (dc === JD_DIGIT) {
      const end = scanNumber(src, i);
      e.emit(i, end, TokenKind.Number);
      i = end;
      mode = swap(valState);
    } else if (dc === JD_QUOTE) {
      i = scanStringDelim(src, i, i + 1, src[i], false, false, true, e);
      mode = swap(valState);
    } else if (dc === JD_BACKTICK) {
      e.emit(i, i + 1, TokenKind.String);
      i++;
      mode = swapPush(valState, JM_TEMPLATE);
    } else if (dc === JD_SLASH) {
      const cmnt = scanJSComment(src, i, n, e);
      if (cmnt >= 0) {
        i = cmnt;
        continue;
      }
      if (isExpr) {
        const end = trySlashRegex(src, i, false, "dgimsuvy", e);
        if (end > i) {
          i = end;
          mode = swap(valState);
          continue;
        }
      }
      emitOper();
    } else if (dc === JD_DOT) {
      if (i + 1 < n && isDigit(src.charCodeAt(i + 1))) {
        const end = scanNumber(src, i);
        e.emit(i, end, TokenKind.Number);
        i = end;
        mode = swap(valState);
        continue;
      }
      if (
        i + 2 < n &&
        src.charCodeAt(i + 1) === 46 &&
        src.charCodeAt(i + 2) === 46
      ) {
        e.emit(i, i + 3, TokenKind.Punctuation);
        i += 3;
      } else {
        e.emit(i, i + 1, TokenKind.Punctuation);
        i++;
        mode = swapPush(valState, JM_AFTER_DOT);
      }
    } else if (dc === JD_OPEN_GROUP) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
      mode = swapPush(valState, JM_EXPR);
    } else if (dc === JD_OPEN_BRACE) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
      mode = swapPush(valState, JM_OBJ_KEY);
    } else if (dc === JD_MODE_PUNCT) {
      let handled = false;
      if (mode === JM_EXPR || mode === JM_VAL) {
        if (ch === 41 || ch === 93 || ch === 125) {
          e.emit(i, i + 1, TokenKind.Punctuation);
          i++;
          mode = pop();
          handled = true;
        }
      } else if (mode === JM_OBJ_KEY) {
        if (ch === 44 || ch === 59) {
          e.emit(i, i + 1, TokenKind.Punctuation);
          i++;
          handled = true;
        } else if (ch === 58) {
          e.emit(i, i + 1, TokenKind.Punctuation);
          i++;
          mode = swap(JM_OBJ_EXPR);
          handled = true;
        } else if (ch === 125) {
          e.emit(i, i + 1, TokenKind.Punctuation);
          i++;
          mode = pop();
          handled = true;
        }
      } else if (mode === JM_OBJ_EXPR || mode === JM_OBJ_VAL) {
        if (ch === 44 || ch === 59) {
          e.emit(i, i + 1, TokenKind.Punctuation);
          i++;
          mode = swap(JM_OBJ_KEY);
          handled = true;
        } else if (ch === 125) {
          e.emit(i, i + 1, TokenKind.Punctuation);
          i++;
          mode = pop();
          handled = true;
        }
      } else if (mode === JM_SWITCH_EXPR || mode === JM_SWITCH_VAL) {
        if (ch === 125) {
          e.emit(i, i + 1, TokenKind.Punctuation);
          i++;
          mode = pop();
          handled = true;
        }
      } else if (mode === JM_TPL_EXPR || mode === JM_TPL_VAL) {
        if (ch === 125) {
          e.emit(i, i + 1, TokenKind.Keyword);
          i++;
          mode = pop();
          handled = true;
        }
      }
      if (!handled) {
        emitPunct();
      }
    } else if (dc === JD_EQ) {
      if (i + 1 < n && src.charCodeAt(i + 1) === 62) {
        e.emit(i, i + 2, TokenKind.Keyword);
        i += 2;
        mode = swap(exprState);
        continue;
      }
      emitOper();
    } else if (dc === JD_PLUS || dc === JD_MINUS) {
      if (i + 1 < n && src.charCodeAt(i + 1) === ch) {
        e.emit(i, i + 2, TokenKind.Operator);
        i += 2;
        mode = swap(valState);
        continue;
      }
      emitOper();
    } else if (dc === JD_AT) {
      if (typed && i + 1 < n && isIdentStart(src.charCodeAt(i + 1))) {
        let end = i + 2;
        while (end < n && isIdentCont(src.charCodeAt(end))) end++;
        e.emit(i, end, TokenKind.Variable);
        i = end;
        continue;
      }
      i++;
    } else if (dc === JD_LT) {
      if (jsx && (isExpr || (i + 1 < n && src.charCodeAt(i + 1) === 47))) {
        const end = tryJSXTag(src, i, self, e);
        if (end > i) {
          i = end;
          mode = swap(valState);
          continue;
        }
      }
      emitOper();
    } else if (dc === JD_OPER) {
      emitOper();
    } else {
      i++;
      while (
        i < n &&
        src.charCodeAt(i) < 256 &&
        JS_DISPATCH[src.charCodeAt(i)] === JD_OTHER
      ) {
        i++;
      }
    }
  }
}

function buildJSGrammar(
  name: string,
  keywords: string,
  types: string,
  typed: boolean,
  jsx: boolean,
  ...aliases: readonly string[]
): Grammar {
  const words = buildWordTable(keywords, types, JS_CONSTS, false);
  const self: Grammar = new Grammar(
    name,
    (src, e) => scanJS(src, words, typed, jsx, self, e),
    ...aliases,
  );
  return self;
}

/** Returns the JavaScript grammar. */
export const js: () => Grammar = /*@__PURE__*/ onceGrammar(() =>
  buildJSGrammar(
    "js",
    JS_KEYWORDS,
    "",
    false,
    false,
    "javascript",
    "mjs",
    "cjs",
  ),
);

/** Returns the TypeScript grammar. */
export const ts: () => Grammar = /*@__PURE__*/ onceGrammar(() =>
  buildJSGrammar(
    "ts",
    TS_KEYWORDS,
    TS_TYPES,
    true,
    false,
    "typescript",
    "mts",
    "cts",
  ),
);

/** Returns the JSX grammar. */
export const jsx: () => Grammar = /*@__PURE__*/ onceGrammar(() =>
  buildJSGrammar("jsx", JS_KEYWORDS, "", false, true),
);

/** Returns the TSX grammar. */
export const tsx: () => Grammar = /*@__PURE__*/ onceGrammar(() =>
  buildJSGrammar("tsx", TS_KEYWORDS, TS_TYPES, true, true),
);

function isJSControlFlowWithParen(w: string): boolean {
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

function canJSKeywordPrecedeRegex(w: string): boolean {
  return w !== "this" && w !== "super" && w !== "debugger";
}

function hasJSCallParen(src: string, pos: number): boolean {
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

function hasJSPropColon(src: string, pos: number): boolean {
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

function isJSFuncRHS(src: string, pos: number): boolean {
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

function tryJSXTag(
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
