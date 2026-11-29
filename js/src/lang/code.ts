import {
  hasCallParen,
  isDigit,
  isIdentCont,
  isIdentStart,
  Cursor,
  emitCommentWithTodo,
  scanEscape,
  scanNumber,
} from "../cursor.js";
import { type Emitter, Grammar } from "../engine.js";
import {
  TokenKind,
  type WordTable,
  WordTable as WordTableClass,
} from "../index.js";

/** Creates a lazily initialized singleton getter for a Grammar. */
export function onceGrammar(build: () => Grammar): () => Grammar {
  let cached: Grammar | undefined;
  return () => {
    if (cached === undefined) {
      cached = build();
    }
    return cached;
  };
}

export type InterpolationKind = "dollarBrace" | "hashBrace" | "backslashParen";

export interface StringInterpolation {
  readonly kind: InterpolationKind;
  readonly quotes: string;
}

export interface PrefixIdentSpec {
  readonly prefixes: string;
  readonly contExtra?: string;
}

export interface CustomHook {
  readonly leadBytes: string;
  readonly scan: (
    src: string,
    pos: number,
    lineStart: boolean,
    e: Emitter,
  ) => number;
}

export interface CodeConfig {
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly keywords?: string;
  readonly types?: string;
  readonly constants?: string;
  readonly typeAfterKeywords?: string;
  readonly caseInsensitive?: boolean;
  readonly lineComments?: readonly string[];
  readonly blockComment?: readonly [string, string];
  readonly nestedBlockComments?: boolean;
  readonly quotes?: string;
  readonly multilineQuotes?: string;
  readonly rawQuotes?: string;
  readonly tripleQuotes?: boolean;
  readonly stringEscapes?: boolean;
  readonly interpolation?: StringInterpolation;
  readonly typeAfterArrow?: boolean;
  readonly bangMacros?: boolean;
  readonly identStartExtra?: string;
  readonly identContExtra?: string;
  readonly prefixIdent?: PrefixIdentSpec;
}

export function buildWordTable(
  keywords: string,
  types: string,
  constants: string,
  caseInsensitive: boolean,
): WordTable {
  const groups = [];
  if (keywords !== "")
    groups.push({ kind: TokenKind.Keyword, words: keywords });
  if (types !== "") groups.push({ kind: TokenKind.Type, words: types });
  if (constants !== "")
    groups.push({ kind: TokenKind.Constant, words: constants });
  return new WordTableClass(caseInsensitive, ...groups);
}

export function scanStringDelim(
  src: string,
  start: number,
  bodyPos: number,
  closeDelim: string,
  multiline: boolean,
  raw: boolean,
  escapes: boolean,
  e: Emitter,
): number {
  const n = src.length;
  if (raw) {
    const idx = src.indexOf(closeDelim, bodyPos);
    if (idx >= 0) {
      let end = idx + closeDelim.length;
      if (!multiline && closeDelim.length === 1) {
        const nl = src.indexOf("\n", bodyPos);
        if (nl >= 0 && nl < idx) {
          end = nl;
        }
      }
      e.emit(start, end, TokenKind.String);
      return end;
    }
    let end = n;
    if (!multiline) {
      const nl = src.indexOf("\n", bodyPos);
      if (nl >= 0) {
        end = nl;
      }
    }
    e.emit(start, end, TokenKind.String);
    return end;
  }

  let i = bodyPos;
  let segStart = start;
  const closeCode = closeDelim.length === 1 ? closeDelim.charCodeAt(0) : -1;
  while (i < n) {
    const ch = src.charCodeAt(i);
    if (ch === 10 && !multiline) {
      e.emit(segStart, i, TokenKind.String);
      return i;
    }
    if (closeCode >= 0) {
      if (ch === closeCode) {
        i++;
        e.emit(segStart, i, TokenKind.String);
        return i;
      }
    } else if (src.startsWith(closeDelim, i)) {
      i += closeDelim.length;
      e.emit(segStart, i, TokenKind.String);
      return i;
    }
    if (ch === 92) {
      const escEnd = scanEscape(src, i);
      if (escapes) {
        if (i > segStart) {
          e.emit(segStart, i, TokenKind.String);
        }
        e.emit(i, escEnd, TokenKind.Escape);
        segStart = escEnd;
      }
      i = escEnd;
      continue;
    }
    i++;
  }
  e.emit(segStart, n, TokenKind.String);
  return n;
}

export function tryPrefixIdent(
  src: string,
  pos: number,
  extra: Uint8Array | undefined,
  kind: TokenKind,
  e: Emitter,
): number {
  const n = src.length;
  if (pos + 1 >= n || !isIdentStart(src.charCodeAt(pos + 1))) {
    return 0;
  }
  let end = pos + 2;
  if (extra !== undefined) {
    while (end < n) {
      const ch = src.charCodeAt(end);
      if (isIdentCont(ch) || (ch < 256 && extra[ch] !== 0)) {
        end++;
      } else {
        break;
      }
    }
  } else {
    while (end < n && isIdentCont(src.charCodeAt(end))) {
      end++;
    }
  }
  e.emit(pos, end, kind);
  return end;
}

const CC_OTHER = 0;
const CC_SPACE = 1;
const CC_IDENT = 2;
const CC_DIGIT = 3;
const CC_PUNCT = 4;
const CC_OPER = 5;
const CC_RULE = 6;

const CF_IDENT_START = 1 << 0;
const CF_IDENT_CONT = 1 << 1;
const CF_CUSTOM = 1 << 2;
const CF_PREFIX_IDENT = 1 << 3;
const CF_PUNCT = 1 << 4;
const CF_OPER = 1 << 5;
const CF_RULE = 1 << 6;

const QF_QUOTE = 1 << 0;
const QF_MULTI = 1 << 1;
const QF_RAW = 1 << 2;
const QF_INTERP = 1 << 3;

interface CompiledHook {
  readonly leadMask: Uint8Array;
  readonly scan: CustomHook["scan"];
}

interface CompiledCode {
  readonly cfg: CodeConfig;
  readonly words: WordTable;
  readonly hasTypeAfter: boolean;
  readonly typeAfterWords: WordTable | undefined;
  readonly hooks: CompiledHook[];
  readonly hasCustom: boolean;
  readonly hasPrefixIdent: boolean;
  readonly prefixCont: Uint8Array | undefined;
  readonly dispatch: Uint8Array;
  readonly charFlags: Uint8Array;
  readonly quoteFlags: Uint8Array;
}

const CM_ROOT = 0;
const CM_AFTER_DOT = 1;
const CM_TYPE_EXPECT = 2;
const CM_INTERP_EXPR = 3;
const CM_INTERP_NESTED = 4;
const CM_INTERP_STR = 5;

interface CodeMode {
  kind: number;
  quote: number;
  triple: boolean;
  multiline: boolean;
}

/** Builds an immutable Grammar from a declarative CodeConfig and optional custom hooks. */
export function buildCodeGrammar(
  cfg: CodeConfig,
  ...hooks: readonly CustomHook[]
): Grammar {
  const words = buildWordTable(
    cfg.keywords ?? "",
    cfg.types ?? "",
    cfg.constants ?? "",
    Boolean(cfg.caseInsensitive),
  );
  const hasTypeAfter = Boolean(cfg.typeAfterKeywords);
  const typeAfterWords = hasTypeAfter
    ? new WordTableClass(Boolean(cfg.caseInsensitive), {
        kind: TokenKind.Keyword,
        words: cfg.typeAfterKeywords!,
      })
    : undefined;

  const dispatch = new Uint8Array(256);
  const charFlags = new Uint8Array(256);
  const quoteFlags = new Uint8Array(256);

  const startExtra = new Uint8Array(256);
  const contExtra = new Uint8Array(256);
  if (cfg.identStartExtra) {
    for (let i = 0; i < cfg.identStartExtra.length; i++) {
      const b = cfg.identStartExtra.charCodeAt(i);
      if (b < 256) startExtra[b] = 1;
    }
  }
  if (cfg.identContExtra) {
    for (let i = 0; i < cfg.identContExtra.length; i++) {
      const b = cfg.identContExtra.charCodeAt(i);
      if (b < 256) contExtra[b] = 1;
    }
  }

  for (let b = 0; b < 256; b++) {
    if (isIdentStart(b) || startExtra[b] !== 0) {
      charFlags[b] |= CF_IDENT_START;
      dispatch[b] = CC_IDENT;
    } else if (isDigit(b)) {
      dispatch[b] = CC_DIGIT;
    }
    if (isIdentCont(b) || startExtra[b] !== 0 || contExtra[b] !== 0) {
      charFlags[b] |= CF_IDENT_CONT;
    }
  }

  for (const b of [32, 9, 10, 13]) {
    dispatch[b] = CC_SPACE;
  }

  const punct = "{}()[].,;:";
  for (let i = 0; i < punct.length; i++) {
    const b = punct.charCodeAt(i);
    charFlags[b] |= CF_PUNCT;
    if (dispatch[b] === CC_OTHER) dispatch[b] = CC_PUNCT;
  }

  const oper = "+-*/%&|^~!=<>?";
  for (let i = 0; i < oper.length; i++) {
    const b = oper.charCodeAt(i);
    charFlags[b] |= CF_OPER;
    if (dispatch[b] === CC_OTHER) dispatch[b] = CC_OPER;
  }

  let prefixCont: Uint8Array | undefined;
  if (cfg.prefixIdent?.contExtra) {
    prefixCont = new Uint8Array(256);
    for (let i = 0; i < cfg.prefixIdent.contExtra.length; i++) {
      const b = cfg.prefixIdent.contExtra.charCodeAt(i);
      if (b < 256) prefixCont[b] = 1;
    }
  }

  if (cfg.multilineQuotes) {
    for (let i = 0; i < cfg.multilineQuotes.length; i++) {
      const q = cfg.multilineQuotes.charCodeAt(i);
      if (q < 256) quoteFlags[q] |= QF_MULTI;
    }
  }
  if (cfg.rawQuotes) {
    for (let i = 0; i < cfg.rawQuotes.length; i++) {
      const q = cfg.rawQuotes.charCodeAt(i);
      if (q < 256) quoteFlags[q] |= QF_RAW;
    }
  }
  if (cfg.quotes) {
    for (let i = 0; i < cfg.quotes.length; i++) {
      const q = cfg.quotes.charCodeAt(i);
      if (q < 256) {
        quoteFlags[q] |= QF_QUOTE;
        charFlags[q] |= CF_RULE;
        dispatch[q] = CC_RULE;
      }
    }
  }
  if (cfg.interpolation) {
    for (let i = 0; i < cfg.interpolation.quotes.length; i++) {
      const q = cfg.interpolation.quotes.charCodeAt(i);
      if (q < 256 && (quoteFlags[q] & (QF_QUOTE | QF_RAW)) === QF_QUOTE) {
        quoteFlags[q] |= QF_INTERP;
      }
    }
  }

  const compiledHooks: CompiledHook[] = [];
  for (const h of hooks) {
    const leadMask = new Uint8Array(256);
    for (let i = 0; i < h.leadBytes.length; i++) {
      const b = h.leadBytes.charCodeAt(i);
      if (b < 256) {
        leadMask[b] = 1;
        charFlags[b] |= CF_CUSTOM | CF_RULE;
        dispatch[b] = CC_RULE;
      }
    }
    compiledHooks.push({ leadMask, scan: h.scan });
  }

  if (cfg.prefixIdent?.prefixes) {
    for (let i = 0; i < cfg.prefixIdent.prefixes.length; i++) {
      const b = cfg.prefixIdent.prefixes.charCodeAt(i);
      if (b < 256) {
        charFlags[b] |= CF_PREFIX_IDENT | CF_RULE;
        dispatch[b] = CC_RULE;
      }
    }
  }
  if (cfg.lineComments) {
    for (const lc of cfg.lineComments) {
      if (lc !== "") {
        const b = lc.charCodeAt(0);
        if (b < 256) {
          charFlags[b] |= CF_RULE;
          dispatch[b] = CC_RULE;
        }
      }
    }
  }
  if (cfg.blockComment && cfg.blockComment[0] !== "") {
    const b = cfg.blockComment[0].charCodeAt(0);
    if (b < 256) {
      charFlags[b] |= CF_RULE;
      dispatch[b] = CC_RULE;
    }
  }
  if (cfg.typeAfterArrow) {
    charFlags[45] |= CF_RULE;
    dispatch[45] = CC_RULE;
  }
  charFlags[46] |= CF_RULE;
  dispatch[46] = CC_RULE;

  const compiled: CompiledCode = {
    cfg,
    words,
    hasTypeAfter,
    typeAfterWords,
    hooks: compiledHooks,
    hasCustom: compiledHooks.length > 0,
    hasPrefixIdent: Boolean(cfg.prefixIdent?.prefixes),
    prefixCont,
    dispatch,
    charFlags,
    quoteFlags,
  };

  return new Grammar(
    cfg.name,
    (src, e) => scanCode(src, compiled, e),
    ...(cfg.aliases ?? []),
  );
}

function popMode(stack: CodeMode[], sp: number): [number, CodeMode] {
  if (sp > 0) {
    sp--;
    return [sp, stack[sp]];
  }
  return [0, { kind: CM_ROOT, quote: 0, triple: false, multiline: false }];
}

function scanCode(src: string, c: CompiledCode, e: Emitter): void {
  const n = src.length;
  if (n === 0) {
    return;
  }

  const stack: CodeMode[] = new Array<CodeMode>(32);
  let sp = 0;
  let mode: CodeMode = {
    kind: CM_ROOT,
    quote: 0,
    triple: false,
    multiline: false,
  };
  stack[0] = mode;

  let i = 0;
  let lineStart = true;
  const cfg = c.cfg;
  const hasTypeExpect = c.hasTypeAfter || Boolean(cfg.typeAfterArrow);
  const { dispatch, charFlags, quoteFlags } = c;
  const interpKind = cfg.interpolation?.kind;

  const emitIdent = (): void => {
    const start = i;
    i++;
    while (i < n) {
      const b = src.charCodeAt(i);
      if (b < 256 ? (charFlags[b] & CF_IDENT_CONT) !== 0 : true) {
        i++;
      } else {
        break;
      }
    }
    if (
      cfg.bangMacros &&
      i < n &&
      src.charCodeAt(i) === 33 &&
      (i + 1 >= n || src.charCodeAt(i + 1) !== 61)
    ) {
      i++;
      e.emit(start, i, TokenKind.Func);
      lineStart = false;
      return;
    }
    const kind = c.words.lookupSpan(src, start, i);
    if (kind === TokenKind.Keyword) {
      e.emit(start, i, TokenKind.Keyword);
      if (
        c.hasTypeAfter &&
        c.typeAfterWords!.lookupSpan(src, start, i) === TokenKind.Keyword &&
        sp + 1 < stack.length
      ) {
        sp++;
        mode = {
          kind: CM_TYPE_EXPECT,
          quote: 0,
          triple: false,
          multiline: false,
        };
        stack[sp] = mode;
      }
    } else if (kind === TokenKind.Type || kind === TokenKind.Constant) {
      e.emit(start, i, kind);
    } else if (hasCallParen(src, i)) {
      e.emit(start, i, TokenKind.Func);
    }
    lineStart = false;
  };

  const emitPunct = (): void => {
    const start = i;
    i++;
    if (interpKind !== undefined && mode.kind !== CM_ROOT) {
      const openB = interpKind === "backslashParen" ? 40 : 123;
      const closeB = interpKind === "backslashParen" ? 41 : 125;
      while (i < n) {
        const b = src.charCodeAt(i);
        if (
          b >= 256 ||
          (charFlags[b] & (CF_PUNCT | CF_RULE)) !== CF_PUNCT ||
          b === openB ||
          b === closeB
        ) {
          break;
        }
        i++;
      }
    } else {
      while (i < n) {
        const b = src.charCodeAt(i);
        if (b >= 256 || (charFlags[b] & (CF_PUNCT | CF_RULE)) !== CF_PUNCT) {
          break;
        }
        i++;
      }
    }
    e.emit(start, i, TokenKind.Punctuation);
    lineStart = false;
  };

  const emitOper = (): void => {
    const start = i;
    i++;
    while (i < n) {
      const b = src.charCodeAt(i);
      if (b >= 256 || (charFlags[b] & (CF_OPER | CF_RULE)) !== CF_OPER) {
        break;
      }
      i++;
    }
    e.emit(start, i, TokenKind.Operator);
    lineStart = false;
  };

  while (i < n && !e.stopped()) {
    if (mode.kind === CM_AFTER_DOT) {
      while (i < n) {
        const ch = src.charCodeAt(i);
        if (ch === 32 || ch === 9 || ch === 10 || ch === 13) {
          lineStart = ch === 10;
          i++;
        } else {
          break;
        }
      }
      if (i < n) {
        const ch = src.charCodeAt(i);
        if (ch < 256 ? (charFlags[ch] & CF_IDENT_START) !== 0 : true) {
          const start = i;
          i++;
          while (i < n) {
            const b = src.charCodeAt(i);
            if (b < 256 ? (charFlags[b] & CF_IDENT_CONT) !== 0 : true) {
              i++;
            } else {
              break;
            }
          }
          if (hasCallParen(src, i)) {
            e.emit(start, i, TokenKind.Func);
          }
          lineStart = false;
        }
      }
      [sp, mode] = popMode(stack, sp);
      continue;
    }

    if (mode.kind === CM_TYPE_EXPECT) {
      if (!hasTypeExpect) {
        mode = { kind: CM_ROOT, quote: 0, triple: false, multiline: false };
        continue;
      }
      while (i < n) {
        const ch = src.charCodeAt(i);
        if (ch === 32 || ch === 9 || ch === 10 || ch === 13) {
          lineStart = ch === 10;
          i++;
        } else {
          break;
        }
      }
      if (i < n) {
        const ch = src.charCodeAt(i);
        if (ch < 256 ? (charFlags[ch] & CF_IDENT_START) !== 0 : true) {
          const start = i;
          i++;
          while (i < n) {
            const b = src.charCodeAt(i);
            if (b < 256 ? (charFlags[b] & CF_IDENT_CONT) !== 0 : true) {
              i++;
            } else {
              break;
            }
          }
          const lk = c.words.lookupSpan(src, start, i);
          if (lk === TokenKind.Keyword || lk === TokenKind.Constant) {
            e.emit(start, i, lk);
          } else {
            e.emit(start, i, TokenKind.Type);
          }
          lineStart = false;
        }
      }
      [sp, mode] = popMode(stack, sp);
      continue;
    }

    if (mode.kind === CM_INTERP_STR) {
      if (interpKind === undefined) {
        mode = { kind: CM_ROOT, quote: 0, triple: false, multiline: false };
        continue;
      }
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
        lineStart = false;
        [sp, mode] = popMode(stack, sp);
        continue;
      }
      if (!mode.triple && ch === mode.quote) {
        e.emit(i, i + 1, TokenKind.String);
        i++;
        lineStart = false;
        [sp, mode] = popMode(stack, sp);
        continue;
      }
      if (!mode.multiline && ch === 10) {
        i++;
        lineStart = true;
        [sp, mode] = popMode(stack, sp);
        continue;
      }
      let matchedInterp = false;
      if (interpKind === "dollarBrace") {
        matchedInterp = ch === 36 && i + 1 < n && src.charCodeAt(i + 1) === 123;
      } else if (interpKind === "hashBrace") {
        matchedInterp = ch === 35 && i + 1 < n && src.charCodeAt(i + 1) === 123;
      } else {
        matchedInterp = ch === 92 && i + 1 < n && src.charCodeAt(i + 1) === 40;
      }
      if (matchedInterp) {
        e.emit(i, i + 2, TokenKind.Keyword);
        i += 2;
        lineStart = false;
        if (sp + 1 < stack.length) {
          sp++;
          mode = {
            kind: CM_INTERP_EXPR,
            quote: 0,
            triple: false,
            multiline: false,
          };
          stack[sp] = mode;
        }
        continue;
      }
      if (cfg.stringEscapes && ch === 92) {
        const escEnd = scanEscape(src, i);
        e.emit(i, escEnd, TokenKind.Escape);
        i = escEnd;
        lineStart = src.charCodeAt(i - 1) === 10;
        continue;
      }
      const start = i;
      for (;;) {
        lineStart = src.charCodeAt(i) === 10;
        i++;
        if (i >= n) break;
        const b = src.charCodeAt(i);
        if (b === mode.quote || (!mode.multiline && b === 10)) break;
        if (b === 92 && (cfg.stringEscapes || interpKind === "backslashParen"))
          break;
        if (
          (interpKind === "dollarBrace" && b === 36) ||
          (interpKind === "hashBrace" && b === 35)
        ) {
          break;
        }
      }
      e.emit(start, i, TokenKind.String);
      continue;
    }

    // CM_ROOT, CM_INTERP_EXPR, CM_INTERP_NESTED
    const ch = src.charCodeAt(i);
    if (interpKind !== undefined && mode.kind !== CM_ROOT) {
      const openB = interpKind === "backslashParen" ? 40 : 123;
      const closeB = interpKind === "backslashParen" ? 41 : 125;
      if (ch === openB) {
        e.emit(i, i + 1, TokenKind.Punctuation);
        i++;
        lineStart = false;
        if (sp + 1 < stack.length) {
          sp++;
          mode = {
            kind: CM_INTERP_NESTED,
            quote: 0,
            triple: false,
            multiline: false,
          };
          stack[sp] = mode;
        }
        continue;
      }
      if (ch === closeB) {
        e.emit(
          i,
          i + 1,
          mode.kind === CM_INTERP_EXPR
            ? TokenKind.Keyword
            : TokenKind.Punctuation,
        );
        i++;
        lineStart = false;
        [sp, mode] = popMode(stack, sp);
        continue;
      }
    }

    const dc = ch < 256 ? dispatch[ch] : CC_IDENT;
    if (dc === CC_RULE) {
      if (ch === 46 && i + 1 < n && isDigit(src.charCodeAt(i + 1))) {
        const end = scanNumber(src, i);
        e.emit(i, end, TokenKind.Number);
        i = end;
        lineStart = false;
        continue;
      }
      if (c.hasCustom && (charFlags[ch] & CF_CUSTOM) !== 0) {
        let matched = false;
        for (let hIdx = 0; hIdx < c.hooks.length; hIdx++) {
          const hk = c.hooks[hIdx];
          if (hk.leadMask[ch] === 0) continue;
          const next = hk.scan(src, i, lineStart, e);
          if (next > i) {
            i = next;
            lineStart = src.charCodeAt(i - 1) === 10;
            matched = true;
            break;
          }
        }
        if (matched) continue;
      }
      if (c.hasPrefixIdent && (charFlags[ch] & CF_PREFIX_IDENT) !== 0) {
        const next = tryPrefixIdent(
          src,
          i,
          c.prefixCont,
          TokenKind.Variable,
          e,
        );
        if (next > i) {
          i = next;
          lineStart = false;
          continue;
        }
      }
      if (cfg.lineComments) {
        let matchedLC = false;
        for (const lc of cfg.lineComments) {
          if (src.startsWith(lc, i)) {
            const body = i + lc.length;
            const nl = src.indexOf("\n", body);
            const end = nl >= 0 ? nl : n;
            emitCommentWithTodo(src, i, end, e);
            i = end;
            lineStart = false;
            matchedLC = true;
            break;
          }
        }
        if (matchedLC) continue;
      }
      if (
        cfg.blockComment &&
        cfg.blockComment[0] !== "" &&
        src.startsWith(cfg.blockComment[0], i)
      ) {
        const openS = cfg.blockComment[0];
        const cur = new Cursor(src, i + openS.length);
        if (cfg.nestedBlockComments) {
          cur.scanNestedComment(openS, cfg.blockComment[1]);
        } else {
          cur.scanUntil(cfg.blockComment[1]);
        }
        emitCommentWithTodo(src, i, cur.pos, e);
        i = cur.pos;
        lineStart = i > 0 && src.charCodeAt(i - 1) === 10;
        continue;
      }
      const qf = quoteFlags[ch];
      if ((qf & QF_QUOTE) !== 0) {
        if (
          cfg.tripleQuotes &&
          i + 2 < n &&
          src.charCodeAt(i + 1) === ch &&
          src.charCodeAt(i + 2) === ch
        ) {
          if ((qf & QF_INTERP) !== 0) {
            e.emit(i, i + 3, TokenKind.String);
            i += 3;
            lineStart = false;
            if (sp + 1 < stack.length) {
              sp++;
              mode = {
                kind: CM_INTERP_STR,
                quote: ch,
                triple: true,
                multiline: true,
              };
              stack[sp] = mode;
            }
          } else {
            i = scanStringDelim(
              src,
              i,
              i + 3,
              src.slice(i, i + 3),
              true,
              (qf & QF_RAW) !== 0,
              Boolean(cfg.stringEscapes),
              e,
            );
            lineStart = i > 0 && src.charCodeAt(i - 1) === 10;
          }
          continue;
        }
        if ((qf & QF_INTERP) !== 0) {
          e.emit(i, i + 1, TokenKind.String);
          i++;
          lineStart = false;
          if (sp + 1 < stack.length) {
            sp++;
            mode = {
              kind: CM_INTERP_STR,
              quote: ch,
              triple: false,
              multiline: (qf & QF_MULTI) !== 0,
            };
            stack[sp] = mode;
          }
        } else {
          i = scanStringDelim(
            src,
            i,
            i + 1,
            src[i],
            (qf & QF_MULTI) !== 0,
            (qf & QF_RAW) !== 0,
            Boolean(cfg.stringEscapes),
            e,
          );
          lineStart = i > 0 && src.charCodeAt(i - 1) === 10;
        }
        continue;
      }
      if (
        cfg.typeAfterArrow &&
        ch === 45 &&
        i + 1 < n &&
        src.charCodeAt(i + 1) === 62
      ) {
        e.emit(i, i + 2, TokenKind.Operator);
        i += 2;
        lineStart = false;
        if (sp + 1 < stack.length) {
          sp++;
          mode = {
            kind: CM_TYPE_EXPECT,
            quote: 0,
            triple: false,
            multiline: false,
          };
          stack[sp] = mode;
        }
        continue;
      }
      if (ch === 46) {
        if (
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
              kind: CM_AFTER_DOT,
              quote: 0,
              triple: false,
              multiline: false,
            };
            stack[sp] = mode;
          }
        }
        lineStart = false;
        continue;
      }
      const cf = charFlags[ch];
      if ((cf & CF_IDENT_START) !== 0) {
        emitIdent();
      } else if ((cf & CF_PUNCT) !== 0) {
        emitPunct();
      } else if ((cf & CF_OPER) !== 0) {
        emitOper();
      } else {
        lineStart = false;
        i++;
      }
      continue;
    }

    if (dc === CC_SPACE) {
      if (ch === 10) lineStart = true;
      i++;
      while (i < n) {
        const ws = src.charCodeAt(i);
        if (ws === 10) {
          lineStart = true;
          i++;
        } else if (ws === 32 || ws === 9 || ws === 13) {
          i++;
        } else {
          break;
        }
      }
    } else if (dc === CC_IDENT) {
      emitIdent();
    } else if (dc === CC_DIGIT) {
      const end = scanNumber(src, i);
      e.emit(i, end, TokenKind.Number);
      i = end;
      lineStart = false;
    } else if (dc === CC_PUNCT) {
      emitPunct();
    } else if (dc === CC_OPER) {
      emitOper();
    } else {
      lineStart = false;
      i++;
      while (i < n) {
        const b = src.charCodeAt(i);
        if (b < 256 && dispatch[b] === CC_OTHER) {
          i++;
        } else {
          break;
        }
      }
    }
  }
}
