import {
  Cursor,
  emitCommentWithTodo,
  hasCallParen,
  isDigit,
  isIdentCont,
  isIdentStart,
  scanEscape,
  scanNumber,
} from "../cursor.js";
import { type Emitter, Grammar } from "../engine.js";
import { TokenKind, WordTable } from "../index.js";
import { onceGrammar } from "./code.js";

const MERMAID_ARROWS = [
  "-.->",
  "<-->",
  "-->>",
  "o--o",
  "x--x",
  "-->",
  "==>",
  "---",
  "->>",
  "--x",
  "-x",
  "--o",
  "-o",
  ":::",
  "->",
];

const TYPST_UNITS = ["pt", "mm", "cm", "in", "em", "fr", "deg", "rad"];

export function isASCIIAlpha(c: number): boolean {
  return (c >= 97 && c <= 122) || (c >= 65 && c <= 90);
}

export function isHyphenIdentCont(c: number): boolean {
  return isIdentCont(c) || c === 45;
}

export function nextCodePointEnd(src: string, pos: number): number {
  if (pos >= src.length) return src.length;
  const c = src.charCodeAt(pos);
  if (c >= 0xd800 && c <= 0xdbff && pos + 1 < src.length) {
    const c2 = src.charCodeAt(pos + 1);
    if (c2 >= 0xdc00 && c2 <= 0xdfff) return pos + 2;
  }
  return pos + 1;
}

export function emitCommentEOL(src: string, pos: number, e: Emitter): number {
  const nl = src.indexOf("\n", pos);
  const end = nl >= 0 ? nl : src.length;
  emitCommentWithTodo(src, pos, end, e);
  return end;
}

export function scanQuotedEscaped(
  src: string,
  pos: number,
  quote: number,
  multiline: boolean,
  e: Emitter,
): number {
  const n = src.length;
  let i = pos + 1;
  let seg = pos;
  while (i < n) {
    const ch = src.charCodeAt(i);
    if (ch === quote) {
      i++;
      e.emit(seg, i, TokenKind.String);
      return i;
    }
    if (!multiline && ch === 10) {
      if (i > seg) e.emit(seg, i, TokenKind.String);
      return i;
    }
    if (ch === 92) {
      if (i > seg) e.emit(seg, i, TokenKind.String);
      let escEnd = nextCodePointEnd(src, i + 1);
      if (i + 1 < n && src.charCodeAt(i + 1) < 0x80) {
        escEnd = scanEscape(src, i);
      }
      e.emit(i, escEnd, TokenKind.Escape);
      i = escEnd;
      seg = i;
      continue;
    }
    i++;
  }
  if (n > seg) e.emit(seg, n, TokenKind.String);
  return n;
}

function scanTexDigits(src: string, pos: number): number {
  const n = src.length;
  let i = pos;
  while (i < n && isDigit(src.charCodeAt(i))) i++;
  if (i + 1 < n && src.charCodeAt(i) === 46 && isDigit(src.charCodeAt(i + 1))) {
    i++;
    while (i < n && isDigit(src.charCodeAt(i))) i++;
  }
  return i;
}

function scanTexMath(
  src: string,
  pos: number,
  inline: boolean,
  e: Emitter,
): number {
  const n = src.length;
  let i = pos;
  while (i < n && !e.stopped()) {
    const ch = src.charCodeAt(i);
    if (inline && (ch === 10 || ch === 36)) return i;
    if (!inline && ch === 36 && i + 1 < n && src.charCodeAt(i + 1) === 36)
      return i;
    if (ch === 37) {
      i = emitCommentEOL(src, i, e);
    } else if (ch === 92) {
      if (i + 1 < n && isASCIIAlpha(src.charCodeAt(i + 1))) {
        let end = i + 2;
        while (end < n && isASCIIAlpha(src.charCodeAt(end))) end++;
        e.emit(i, end, TokenKind.Func);
        i = end;
      } else if (i + 1 < n) {
        const end = nextCodePointEnd(src, i + 1);
        e.emit(i, end, TokenKind.Escape);
        i = end;
      } else {
        i++;
      }
    } else if (isDigit(ch)) {
      const end = scanTexDigits(src, i);
      e.emit(i, end, TokenKind.Number);
      i = end;
    } else if (
      ch === 123 ||
      ch === 125 ||
      ch === 91 ||
      ch === 93 ||
      ch === 40 ||
      ch === 41
    ) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
    } else if (
      ch === 94 ||
      ch === 95 ||
      ch === 43 ||
      ch === 45 ||
      ch === 61 ||
      ch === 60 ||
      ch === 62 ||
      ch === 42 ||
      ch === 47 ||
      ch === 38 ||
      ch === 124 ||
      ch === 33
    ) {
      e.emit(i, i + 1, TokenKind.Operator);
      i++;
    } else {
      i++;
    }
  }
  return i;
}

function scanTex(src: string, texWords: WordTable, e: Emitter): void {
  const n = src.length;
  let i = 0;
  while (i < n && !e.stopped()) {
    const ch = src.charCodeAt(i);
    if (ch === 37) {
      i = emitCommentEOL(src, i, e);
    } else if (ch === 92) {
      if (i + 1 < n && isASCIIAlpha(src.charCodeAt(i + 1))) {
        let end = i + 2;
        while (end < n && isASCIIAlpha(src.charCodeAt(end))) end++;
        let kind = texWords.lookupSpan(src, i + 1, end);
        if (kind === TokenKind.Plain) kind = TokenKind.Func;
        e.emit(i, end, kind);
        i = end;
      } else if (i + 1 < n) {
        const end = nextCodePointEnd(src, i + 1);
        e.emit(i, end, TokenKind.Escape);
        i = end;
      } else {
        i++;
      }
    } else if (ch === 36) {
      if (i + 1 < n && src.charCodeAt(i + 1) === 36) {
        e.emit(i, i + 2, TokenKind.Keyword);
        i = scanTexMath(src, i + 2, false, e);
        if (
          i + 1 < n &&
          src.charCodeAt(i) === 36 &&
          src.charCodeAt(i + 1) === 36
        ) {
          e.emit(i, i + 2, TokenKind.Keyword);
          i += 2;
        }
      } else {
        e.emit(i, i + 1, TokenKind.Keyword);
        i = scanTexMath(src, i + 1, true, e);
        if (i < n && src.charCodeAt(i) === 36) {
          e.emit(i, i + 1, TokenKind.Keyword);
          i++;
        }
      }
    } else if (
      ch === 123 ||
      ch === 125 ||
      ch === 91 ||
      ch === 93 ||
      ch === 40 ||
      ch === 41
    ) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
    } else if (ch === 38) {
      e.emit(i, i + 1, TokenKind.Operator);
      i++;
    } else if (
      isDigit(ch) &&
      (i === 0 || !isIdentCont(src.charCodeAt(i - 1)))
    ) {
      const end = scanTexDigits(src, i);
      e.emit(i, end, TokenKind.Number);
      i = end;
    } else {
      i++;
    }
  }
}

function scanTypstMath(src: string, pos: number, e: Emitter): number {
  const n = src.length;
  let i = pos;
  while (i < n && !e.stopped() && src.charCodeAt(i) !== 36) {
    const ch = src.charCodeAt(i);
    if (ch === 47 && i + 1 < n && src.charCodeAt(i + 1) === 47) {
      i = emitCommentEOL(src, i, e);
    } else if (ch === 34) {
      i = scanQuotedEscaped(src, i, 34, true, e);
    } else if (isDigit(ch)) {
      const end = scanNumber(src, i);
      e.emit(i, end, TokenKind.Number);
      i = end;
    } else if (isIdentStart(ch)) {
      let end = i + 1;
      while (end < n && isHyphenIdentCont(src.charCodeAt(end))) end++;
      e.emit(
        i,
        end,
        hasCallParen(src, end) ? TokenKind.Func : TokenKind.Variable,
      );
      i = end;
    } else if (
      ch === 94 ||
      ch === 95 ||
      ch === 43 ||
      ch === 45 ||
      ch === 61 ||
      ch === 60 ||
      ch === 62 ||
      ch === 42 ||
      ch === 47 ||
      ch === 38 ||
      ch === 124 ||
      ch === 33
    ) {
      e.emit(i, i + 1, TokenKind.Operator);
      i++;
    } else if (
      ch === 40 ||
      ch === 41 ||
      ch === 91 ||
      ch === 93 ||
      ch === 123 ||
      ch === 125 ||
      ch === 44 ||
      ch === 59
    ) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
    } else {
      i++;
    }
  }
  return i;
}

const TYPST_MARKUP = 0;
const TYPST_CODE = 1;

function scanTypst(src: string, typstWords: WordTable, e: Emitter): void {
  const n = src.length;
  let i = 0;
  let lineStart = true;
  const stack = new Uint8Array(32);
  let sp = 0;
  let stmtCode = false;
  let afterHash = false;
  while (i < n && !e.stopped()) {
    const ch = src.charCodeAt(i);
    if (ch === 10) {
      lineStart = true;
      if (sp === 0) stmtCode = false;
      afterHash = false;
      i++;
      continue;
    }
    if (ch === 32 || ch === 9 || ch === 13) {
      afterHash = false;
      i++;
      continue;
    }
    if (lineStart && ch === 61) {
      let j = i + 1;
      while (j < n && src.charCodeAt(j) === 61) j++;
      if (j < n && (src.charCodeAt(j) === 32 || src.charCodeAt(j) === 9)) {
        const nl = src.indexOf("\n", j);
        const end = nl >= 0 ? nl : n;
        e.emit(i, end, TokenKind.Section);
        i = end;
        lineStart = false;
        afterHash = false;
        continue;
      }
    }

    const inCode = stack[sp] === TYPST_CODE || (sp === 0 && stmtCode);

    if (ch === 47 && i + 1 < n && src.charCodeAt(i + 1) === 47) {
      i = emitCommentEOL(src, i, e);
      lineStart = false;
      afterHash = false;
    } else if (ch === 47 && i + 1 < n && src.charCodeAt(i + 1) === 42) {
      const cur = new Cursor(src, i + 2);
      cur.scanNestedComment("/*", "*/");
      emitCommentWithTodo(src, i, cur.pos, e);
      i = cur.pos;
      lineStart = i > 0 && src.charCodeAt(i - 1) === 10;
      afterHash = false;
    } else if (
      ch === 96 &&
      i + 2 < n &&
      src.charCodeAt(i + 1) === 96 &&
      src.charCodeAt(i + 2) === 96
    ) {
      const cur = new Cursor(src, i + 3);
      cur.scanUntil("```");
      e.emit(i, cur.pos, TokenKind.String);
      i = cur.pos;
      lineStart = i > 0 && src.charCodeAt(i - 1) === 10;
      afterHash = false;
    } else if (ch === 96) {
      const cur = new Cursor(src, i + 1);
      cur.scanUntilByte(96);
      e.emit(i, cur.pos, TokenKind.String);
      i = cur.pos;
      lineStart = i > 0 && src.charCodeAt(i - 1) === 10;
      afterHash = false;
    } else if (ch === 34) {
      i = scanQuotedEscaped(src, i, 34, true, e);
      lineStart = i > 0 && src.charCodeAt(i - 1) === 10;
      afterHash = false;
    } else if (ch === 36) {
      e.emit(i, i + 1, TokenKind.Keyword);
      i = scanTypstMath(src, i + 1, e);
      if (i < n && src.charCodeAt(i) === 36) {
        e.emit(i, i + 1, TokenKind.Keyword);
        i++;
      }
      lineStart = i > 0 && src.charCodeAt(i - 1) === 10;
      afterHash = false;
    } else if (ch === 64 && i + 1 < n && isIdentStart(src.charCodeAt(i + 1))) {
      let end = i + 2;
      while (end < n && isHyphenIdentCont(src.charCodeAt(end))) end++;
      e.emit(i, end, TokenKind.Variable);
      i = end;
      lineStart = false;
      afterHash = false;
    } else if (ch === 35) {
      if (i + 1 < n && isIdentStart(src.charCodeAt(i + 1))) {
        let end = i + 2;
        while (end < n && isHyphenIdentCont(src.charCodeAt(end))) end++;
        let kind = typstWords.lookupSpan(src, i + 1, end);
        if (kind === TokenKind.Plain) {
          kind = TokenKind.Func;
          afterHash = true;
        } else if (kind === TokenKind.Keyword) {
          stmtCode = true;
          afterHash = false;
        } else {
          afterHash = false;
        }
        e.emit(i, end, kind);
        i = end;
      } else {
        e.emit(i, i + 1, TokenKind.Keyword);
        i++;
        afterHash = true;
      }
      lineStart = false;
    } else if (ch === 40 || ch === 123) {
      if (inCode || afterHash) {
        e.emit(i, i + 1, TokenKind.Punctuation);
        if (sp + 1 < stack.length) stack[++sp] = TYPST_CODE;
      } else if (sp + 1 < stack.length) {
        stack[++sp] = TYPST_MARKUP;
      }
      afterHash = false;
      i++;
      lineStart = false;
    } else if (ch === 91) {
      if (inCode || afterHash) e.emit(i, i + 1, TokenKind.Punctuation);
      if (sp + 1 < stack.length) stack[++sp] = TYPST_MARKUP;
      afterHash = false;
      i++;
      lineStart = false;
    } else if (ch === 41 || ch === 125 || ch === 93) {
      let wasCode = false;
      if (sp > 0) {
        wasCode = stack[sp] === TYPST_CODE;
        sp--;
      }
      if (wasCode || stack[sp] === TYPST_CODE || (sp === 0 && stmtCode)) {
        e.emit(i, i + 1, TokenKind.Punctuation);
      }
      afterHash = false;
      i++;
      lineStart = false;
    } else if (ch === 59) {
      if (inCode) e.emit(i, i + 1, TokenKind.Punctuation);
      if (sp === 0) stmtCode = false;
      afterHash = false;
      i++;
      lineStart = false;
    } else if (
      isIdentStart(ch) &&
      (i === 0 || !isHyphenIdentCont(src.charCodeAt(i - 1)))
    ) {
      let end = i + 1;
      while (end < n && isHyphenIdentCont(src.charCodeAt(end))) end++;
      if (inCode) {
        let kind = typstWords.lookupSpan(src, i, end);
        if (kind === TokenKind.Plain && hasCallParen(src, end))
          kind = TokenKind.Func;
        if (kind !== TokenKind.Plain) e.emit(i, end, kind);
      }
      afterHash = false;
      i = end;
      lineStart = false;
    } else if (
      isDigit(ch) &&
      (i === 0 || !isHyphenIdentCont(src.charCodeAt(i - 1)))
    ) {
      let end = scanNumber(src, i);
      if (end < n && src.charCodeAt(end) === 37) {
        end++;
      } else {
        for (const u of TYPST_UNITS) {
          if (
            src.startsWith(u, end) &&
            (end + u.length >= n ||
              !isHyphenIdentCont(src.charCodeAt(end + u.length)))
          ) {
            end += u.length;
            break;
          }
        }
      }
      if (inCode) e.emit(i, end, TokenKind.Number);
      afterHash = false;
      i = end;
      lineStart = false;
    } else if (ch === 46 || ch === 44 || ch === 58) {
      if (inCode) e.emit(i, i + 1, TokenKind.Punctuation);
      afterHash = false;
      i++;
      lineStart = false;
    } else if (
      ch === 43 ||
      ch === 45 ||
      ch === 42 ||
      ch === 47 ||
      ch === 61 ||
      ch === 60 ||
      ch === 62 ||
      ch === 33 ||
      ch === 38 ||
      ch === 124
    ) {
      if (inCode) e.emit(i, i + 1, TokenKind.Operator);
      afterHash = false;
      i++;
      lineStart = false;
    } else {
      afterHash = false;
      i++;
      lineStart = false;
    }
  }
}

function matchMermaidArrow(src: string, pos: number): string {
  for (const arrow of MERMAID_ARROWS) {
    if (src.startsWith(arrow, pos)) return arrow;
  }
  return "";
}

function scanMermaid(
  src: string,
  headerWords: WordTable,
  keywords: WordTable,
  e: Emitter,
): void {
  const n = src.length;
  let i = 0;
  let lineStart = true;
  let labelDepth = 0;
  while (i < n && !e.stopped()) {
    const ch = src.charCodeAt(i);
    if (ch === 10) {
      lineStart = true;
      labelDepth = 0;
      i++;
      continue;
    }
    if (ch === 32 || ch === 9 || ch === 13) {
      i++;
      continue;
    }
    if (
      ch === 45 ||
      ch === 60 ||
      ch === 61 ||
      ch === 111 ||
      ch === 120 ||
      ch === 58
    ) {
      const arrow = matchMermaidArrow(src, i);
      if (arrow !== "") {
        e.emit(i, i + arrow.length, TokenKind.Operator);
        i += arrow.length;
        lineStart = false;
        continue;
      }
    }
    if (ch === 37 && i + 1 < n && src.charCodeAt(i + 1) === 37) {
      i = emitCommentEOL(src, i, e);
    } else if (ch === 34 || ch === 39) {
      i = scanQuotedEscaped(src, i, ch, false, e);
    } else if (ch === 124) {
      const nl = src.indexOf("\n", i + 1);
      const lineEnd = nl >= 0 ? nl : n;
      const closeIdx = src.indexOf("|", i + 1);
      if (closeIdx >= 0 && closeIdx < lineEnd) {
        const end = closeIdx + 1;
        e.emit(i, end, TokenKind.String);
        i = end;
      } else if (i + 1 < lineEnd) {
        e.emit(i, lineEnd, TokenKind.String);
        i = lineEnd;
      } else {
        i++;
      }
    } else if (isIdentStart(ch)) {
      let end = i + 1;
      while (end < n && isHyphenIdentCont(src.charCodeAt(end))) end++;
      if (lineStart && labelDepth === 0) {
        const hk = headerWords.lookupSpan(src, i, end);
        if (hk !== TokenKind.Plain) {
          e.emit(i, end, hk);
          i = end;
          lineStart = false;
          continue;
        }
      }
      if (labelDepth === 0) {
        const kk = keywords.lookupSpan(src, i, end);
        if (kk !== TokenKind.Plain) e.emit(i, end, kk);
      }
      i = end;
    } else if (isDigit(ch)) {
      const end = scanNumber(src, i);
      e.emit(i, end, TokenKind.Number);
      i = end;
    } else if (ch === 123 || ch === 40 || ch === 91) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      labelDepth++;
      i++;
    } else if (ch === 125 || ch === 41 || ch === 93) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      if (labelDepth > 0) labelDepth--;
      i++;
    } else if (ch === 46 || ch === 44 || ch === 59 || ch === 58) {
      e.emit(i, i + 1, TokenKind.Punctuation);
      i++;
    } else if (
      ch === 61 ||
      ch === 43 ||
      ch === 45 ||
      ch === 42 ||
      ch === 47 ||
      ch === 60 ||
      ch === 62
    ) {
      e.emit(i, i + 1, TokenKind.Operator);
      i++;
    } else {
      i++;
    }
    lineStart = false;
  }
}

/** Returns the TeX / LaTeX grammar. */
export const tex: () => Grammar = /*@__PURE__*/ onceGrammar(() => {
  const words = new WordTable(
    false,
    {
      kind: TokenKind.Section,
      words:
        "part chapter section subsection subsubsection paragraph subparagraph title",
    },
    {
      kind: TokenKind.Keyword,
      words:
        "documentclass documentstyle usepackage begin end newcommand renewcommand providecommand def let input include if else fi item label ref eqref pageref cite footnote caption author date maketitle",
    },
  );
  return new Grammar("tex", (src, e) => scanTex(src, words, e), "latex");
});

/** Returns the Typst markup grammar. */
export const typst: () => Grammar = /*@__PURE__*/ onceGrammar(() => {
  const words = new WordTable(
    false,
    {
      kind: TokenKind.Keyword,
      words:
        "let set show import include if else for in while break continue return and or not as context",
    },
    { kind: TokenKind.Constant, words: "true false none auto" },
  );
  return new Grammar("typst", (src, e) => scanTypst(src, words, e), "typ");
});

/** Returns the Mermaid diagram grammar. */
export const mermaid: () => Grammar = /*@__PURE__*/ onceGrammar(() => {
  const headerWords = new WordTable(false, {
    kind: TokenKind.Section,
    words:
      "graph flowchart sequenceDiagram classDiagram stateDiagram stateDiagram-v2 erDiagram gantt pie gitGraph journey mindmap timeline quadrantChart xychart-beta block-beta sankey-beta C4Context C4Container C4Component",
  });
  const keywords = new WordTable(false, {
    kind: TokenKind.Keyword,
    words:
      "subgraph end direction participant actor activate deactivate note loop alt else opt par and critical break rect state class style classDef linkStyle click title section dateFormat axisFormat accTitle accDescr TB TD BT RL LR over left right of as",
  });
  return new Grammar(
    "mermaid",
    (src, e) => scanMermaid(src, headerWords, keywords, e),
    "mmd",
  );
});
