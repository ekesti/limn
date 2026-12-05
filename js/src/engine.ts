import { type Token, TokenKind } from "./token.js";

const MAX_EMBED_DEPTH = 16;

/** Tokenizes src by calling e.emit for recognized spans. */
export type ScanFunc = (src: string, e: Emitter) => void;

/** Immutable language definition pairing a canonical name, aliases, and scanner function. */
export class Grammar {
  readonly name: string;
  readonly aliases: readonly string[];
  /** @internal */
  readonly scan: ScanFunc;

  constructor(name: string, scan: ScanFunc, ...aliases: readonly string[]) {
    this.name = name.toLowerCase();
    this.aliases = [...aliases];
    this.scan = scan;
  }
}

/** Immutable lookup table of Grammars by canonical name and alias. */
export class Registry {
  private readonly byName = new Map<string, Grammar>();
  private readonly grammars: Grammar[] = [];

  constructor(grammars: Iterable<Grammar> = []) {
    const seen = new Map<string, number>();
    for (const g of grammars) {
      if (!g || g.name === "") {
        continue;
      }
      const canon = g.name.toLowerCase();
      const idx = seen.get(canon);
      if (idx !== undefined) {
        this.grammars[idx] = g;
      } else {
        seen.set(canon, this.grammars.length);
        this.grammars.push(g);
      }
      this.byName.set(canon, g);
      for (const alias of g.aliases) {
        if (alias !== "") {
          this.byName.set(alias.toLowerCase(), g);
        }
      }
    }
  }

  /** Returns a new Registry containing all grammars from this plus extra (overriding on conflict). */
  with(extra: Iterable<Grammar>): Registry {
    return new Registry([...this.grammars, ...extra]);
  }

  /** Looks up a Grammar by canonical name or alias (ASCII case-insensitive). */
  lookup(name: string): Grammar | undefined {
    if (name === "") {
      return undefined;
    }
    return this.byName.get(name) ?? this.byName.get(name.toLowerCase());
  }

  /** Returns sorted canonical grammar names in the Registry. */
  names(): string[] {
    return this.grammars.map((g) => g.name).sort();
  }

  /** Streams tokens for the named language, falling back to Plain if unknown. */
  eachToken(src: string, lang: string, fn: (tok: Token) => void): void {
    eachToken(src, this.lookup(lang), this, fn);
  }

  /** Streams tokens while fn returns true for the named language. */
  eachTokenWhile(src: string, lang: string, fn: (tok: Token) => boolean): void {
    eachTokenWhile(src, this.lookup(lang), this, fn);
  }

  /** Appends tokens for the named language onto dst. */
  tokenizeInto(dst: Token[], src: string, lang: string): Token[] {
    return tokenizeInto(dst, src, this.lookup(lang), this);
  }

  /** Tokenizes src for the named language. */
  tokenize(src: string, lang: string): Token[] {
    return tokenize(src, this.lookup(lang), this);
  }

  /** Incrementally scans tail (starting at baseOffset in the document) from checkpoint. */
  scanFrom(
    tail: string,
    baseOffset: number,
    checkpoint: Checkpoint,
    lang: string,
    onToken: (tok: Token) => void,
    onCheckpoint?: (offset: number, cp: Checkpoint) => boolean | void,
  ): void {
    scanFrom(tail, baseOffset, checkpoint, this.lookup(lang), this, onToken, onCheckpoint);
  }
}

/** @internal */
export type CloseCond =
  | { readonly tag: 1; readonly strIdx: number; readonly flags: number; readonly afterMaskIdx: number }
  | { readonly tag: 2; readonly ch: number; readonly minLen: number; readonly maxLead: number; readonly closeKind: TokenKind }
  | { readonly tag: 3; readonly delim: string; readonly flags: number; readonly closeKind: TokenKind };

/** @internal */
export type EmbedTarget =
  | { readonly tag: 1; readonly embedIdx: number; readonly fallback: TokenKind }
  | { readonly tag: 2; readonly lang: string; readonly fallback: TokenKind }
  | { readonly tag: 3; readonly startMode: number; readonly fallback: TokenKind };

/** @internal */
export interface EmbedFrame {
  readonly outerMode: number;
  readonly outerStack: Uint8Array;
  readonly close: CloseCond;
  readonly target: EmbedTarget;
  readonly key: string;
}

const EMPTY_U8 = /* @__PURE__ */ new Uint8Array(0);
const EMPTY_EMBEDS: readonly EmbedFrame[] = [];
const CUSTOM_MODE = -2;

function stackKey(s: Uint8Array): string {
  let out = "";
  for (let i = 0; i < s.length; i++) out += String.fromCharCode(s[i]!);
  return out;
}

/** @internal */
export function buildEmbedFrame(
  outerMode: number,
  outerStack: Uint8Array,
  close: CloseCond,
  target: EmbedTarget,
): EmbedFrame {
  let ck: string;
  if (close.tag === 1) {
    ck = `u:${close.strIdx},${close.flags},${close.afterMaskIdx}`;
  } else if (close.tag === 2) {
    ck = `f:${close.ch},${close.minLen},${close.maxLead},${close.closeKind}`;
  } else {
    ck = `l:${close.flags},${close.closeKind},${close.delim.length}:${close.delim}`;
  }
  let tk: string;
  if (target.tag === 1) {
    tk = `d:${target.embedIdx},${target.fallback}`;
  } else if (target.tag === 2) {
    tk = `k:${target.fallback},${target.lang.length}:${target.lang}`;
  } else {
    tk = `s:${target.startMode},${target.fallback}`;
  }
  const key = `${outerMode}|${outerStack.length}:${stackKey(outerStack)}|${ck}|${tk}`;
  return { outerMode, outerStack, close, target, key };
}

/** Opaque, immutable scanner state captured at a safe line start. */
export class Checkpoint {
  /** Initial scanner state at the start of a document (offset 0). */
  static readonly INITIAL: Checkpoint = /* @__PURE__ */ new Checkpoint(-1, EMPTY_U8, EMPTY_EMBEDS, "");

  /** @internal */ readonly _mode: number;
  /** @internal */ readonly _stack: Uint8Array;
  /** @internal */ readonly _embeds: readonly EmbedFrame[];
  private readonly _key: string;

  private constructor(
    mode: number,
    stack: Uint8Array,
    embeds: readonly EmbedFrame[],
    key: string,
  ) {
    this._mode = mode;
    this._stack = stack;
    this._embeds = embeds;
    this._key = key;
  }

  /** Reports whether this is the initial start-of-document checkpoint. */
  get isInitial(): boolean {
    return this._mode === -1 && this._embeds.length === 0;
  }

  /** Reports whether this checkpoint represents the same scanner state as other. */
  equals(other: Checkpoint): boolean {
    return this === other || this._key === other._key;
  }

  /** @internal */
  static _fromVM(
    startMode: number,
    mode: number,
    stackBuf: Uint8Array,
    stackBase: number,
    sp: number,
    embeds: readonly EmbedFrame[],
  ): Checkpoint {
    if (embeds.length === 0 && sp === 0 && mode === startMode) {
      return Checkpoint.INITIAL;
    }
    const stack = sp > 0 ? stackBuf.slice(stackBase, stackBase + sp) : EMPTY_U8;
    const emCopy = embeds.length > 0 ? embeds.slice() : EMPTY_EMBEDS;
    let key = `${mode}|${sp}:${stackKey(stack)}`;
    if (emCopy.length > 0) {
      for (let i = 0; i < emCopy.length; i++) key += `;${emCopy[i]!.key}`;
    }
    return new Checkpoint(mode, stack, emCopy, key);
  }

  /** @internal */
  static _fromCustom(state: Uint8Array): Checkpoint {
    if (state.length === 0) {
      return Checkpoint.INITIAL;
    }
    const copy = new Uint8Array(state);
    return new Checkpoint(CUSTOM_MODE, copy, EMPTY_EMBEDS, `c:${stackKey(copy)}`);
  }

  /** @internal */
  _customState(): Uint8Array {
    return this._mode === CUSTOM_MODE ? new Uint8Array(this._stack) : EMPTY_U8;
  }
}

class Sink {
  readonly reg: Registry | undefined;
  readonly srcLen: number;
  lastEnd = 0;
  depth = 0;
  defaultKind: TokenKind = TokenKind.Plain;
  hasPending = false;
  pendingStart = 0;
  pendingEnd = 0;
  pendingKind: TokenKind = TokenKind.Plain;
  stop = false;
  cpActive = false;
  cpSuppress = 0;
  resumeCP: Checkpoint | undefined = undefined;
  resumeFrameIdx = 0;
  readonly activeEmbeds: EmbedFrame[] = [];

  private readonly dst: Token[] | undefined;
  private readonly fnEach: ((tok: Token) => void) | undefined;
  private readonly fnWhile: ((tok: Token) => boolean) | undefined;
  private readonly fnSpan:
    | ((start: number, end: number, kind: TokenKind) => void)
    | undefined;
  readonly fnCP:
    | ((offset: number, cp: Checkpoint) => boolean | void)
    | undefined;

  constructor(
    reg: Registry | undefined,
    srcLen: number,
    dst: Token[] | undefined,
    fnEach: ((tok: Token) => void) | undefined,
    fnWhile: ((tok: Token) => boolean) | undefined,
    fnSpan?: (start: number, end: number, kind: TokenKind) => void,
    baseOffset = 0,
    fnCP?: (offset: number, cp: Checkpoint) => boolean | void,
    resumeCP?: Checkpoint,
  ) {
    this.reg = reg;
    this.srcLen = srcLen;
    this.lastEnd = baseOffset;
    this.dst = dst;
    this.fnEach = fnEach;
    this.fnWhile = fnWhile;
    this.fnSpan = fnSpan;
    this.fnCP = fnCP;
    this.cpActive = fnCP !== undefined;
    if (resumeCP !== undefined && !resumeCP.isInitial) {
      this.resumeCP = resumeCP;
    }
  }

  emitBound(
    base: number,
    limit: number,
    start: number,
    end: number,
    kind: TokenKind,
  ): void {
    if (this.stop) {
      return;
    }
    const clampedStart = start < 0 ? 0 : start;
    let absStart = base + clampedStart;
    let absEnd = base + end;
    if (absEnd > limit) {
      absEnd = limit;
    }
    if (absStart < this.lastEnd) {
      absStart = this.lastEnd;
    }
    if (absStart >= absEnd) {
      return;
    }

    const dst = this.dst;
    if (dst !== undefined) {
      if (absStart > this.lastEnd) {
        const def = this.defaultKind;
        if (kind === def) {
          if (this.hasPending && this.pendingKind === def) {
            this.pendingEnd = absEnd;
          } else {
            if (this.hasPending) {
              dst.push({ start: this.pendingStart, end: this.pendingEnd, kind: this.pendingKind });
            }
            this.pendingStart = this.lastEnd;
            this.pendingEnd = absEnd;
            this.pendingKind = def;
            this.hasPending = true;
          }
        } else {
          if (this.hasPending && this.pendingKind === def) {
            dst.push({ start: this.pendingStart, end: absStart, kind: def });
          } else {
            if (this.hasPending) {
              dst.push({ start: this.pendingStart, end: this.pendingEnd, kind: this.pendingKind });
            }
            dst.push({ start: this.lastEnd, end: absStart, kind: def });
          }
          this.pendingStart = absStart;
          this.pendingEnd = absEnd;
          this.pendingKind = kind;
          this.hasPending = true;
        }
      } else if (this.hasPending && this.pendingKind === kind) {
        this.pendingEnd = absEnd;
      } else {
        if (this.hasPending) {
          dst.push({ start: this.pendingStart, end: this.pendingEnd, kind: this.pendingKind });
        }
        this.pendingStart = absStart;
        this.pendingEnd = absEnd;
        this.pendingKind = kind;
        this.hasPending = true;
      }
      this.lastEnd = absEnd;
      return;
    }

    if (absStart > this.lastEnd) {
      this.pushToken(this.lastEnd, absStart, this.defaultKind);
      if (this.stop) {
        return;
      }
    }

    this.pushToken(absStart, absEnd, kind);
    this.lastEnd = absEnd;
  }

  emitRaw(start: number, end: number, kind: TokenKind): void {
    if (start < end) {
      this.pushToken(start, end, kind);
    }
  }

  fillGap(upTo: number): void {
    if (this.stop || upTo <= this.lastEnd) {
      return;
    }
    const clamped = upTo > this.srcLen ? this.srcLen : upTo;
    if (clamped > this.lastEnd) {
      this.pushToken(this.lastEnd, clamped, this.defaultKind);
      this.lastEnd = clamped;
    }
  }

  pushToken(start: number, end: number, kind: TokenKind): void {
    if (this.hasPending) {
      if (this.pendingKind === kind && this.pendingEnd === start) {
        this.pendingEnd = end;
        return;
      }
      this.flushPending();
      if (this.stop) {
        return;
      }
    }
    this.pendingStart = start;
    this.pendingEnd = end;
    this.pendingKind = kind;
    this.hasPending = true;
  }

  private flushPending(): void {
    this.hasPending = false;
    if (this.fnSpan !== undefined) {
      this.fnSpan(this.pendingStart, this.pendingEnd, this.pendingKind);
      return;
    }
    const tok: Token = {
      start: this.pendingStart,
      end: this.pendingEnd,
      kind: this.pendingKind,
    };
    if (this.dst !== undefined) {
      this.dst.push(tok);
    } else if (this.fnEach !== undefined) {
      this.fnEach(tok);
    } else if (this.fnWhile !== undefined) {
      if (!this.fnWhile(tok)) {
        this.stop = true;
      }
    }
  }

  flushAll(): void {
    if (!this.stop && this.hasPending) {
      this.flushPending();
    }
  }

  finish(): void {
    if (!this.stop && this.lastEnd < this.srcLen) {
      this.pushToken(this.lastEnd, this.srcLen, this.defaultKind);
      this.lastEnd = this.srcLen;
    }
    this.flushAll();
  }
}

/** Receives non-overlapping tokens from a scanner and forwards them to the engine. */
export class Emitter {
  private readonly s: Sink;
  private readonly base: number;
  private readonly limit: number;
  private readonly resumed: boolean;

  /** @internal */
  constructor(s: Sink, base: number, limit: number, resumed = false) {
    this.s = s;
    this.base = base;
    this.limit = limit;
    this.resumed = resumed;
  }

  /** Reports whether the consumer requested early termination (from eachTokenWhile or scanFrom). */
  stopped(): boolean {
    return this.s.stop;
  }

  /** Reports whether the active top-level scan is collecting line-start checkpoints (inside scanFrom at depth 0). */
  wantsCheckpoints(): boolean {
    return this.s.depth === 0 && this.s.cpActive && this.s.cpSuppress === 0;
  }

  /** Returns a copy of the custom scanner state bytes carried by the Checkpoint passed to scanFrom. */
  resumeState(): Uint8Array {
    if (this.s.depth > 0 || this.s.resumeCP === undefined) {
      return EMPTY_U8;
    }
    return this.s.resumeCP._customState();
  }

  /**
   * Reports a resumable custom scanner state at offset relative to the current scanner slice
   * (typically immediately after '\n'). Must be called before emitting tokens at or past offset
   * (calls behind already-emitted tokens are ignored). Flushes pending tokens before offset and
   * returns false if the caller requested early termination.
   */
  checkpoint(offset: number, state: Uint8Array): boolean {
    const s = this.s;
    if (s.stop) return false;
    if (!this.wantsCheckpoints()) return true;
    const maxRel = this.limit - this.base;
    const rel = offset < 0 ? 0 : offset > maxRel ? maxRel : offset;
    const absPos = this.base + rel;
    if (absPos < s.lastEnd) return true;
    s.fillGap(absPos);
    s.flushAll();
    if (s.stop) return false;
    const cp = Checkpoint._fromCustom(state);
    if (s.fnCP !== undefined && s.fnCP(absPos, cp) === false) {
      s.stop = true;
      return false;
    }
    return true;
  }

  /** Reports whether this scanner slice was resumed mid-document (offset > 0). */
  isResumed(): boolean {
    return this.resumed;
  }

  /** @internal */
  checkpointsActive(): boolean {
    return this.s.cpActive && this.s.cpSuppress === 0;
  }

  /** @internal */
  takeResume(): { readonly cp: Checkpoint; readonly frameIdx: number } | undefined {
    const cp = this.s.resumeCP;
    if (cp === undefined || this.s.cpSuppress > 0) return undefined;
    this.s.resumeCP = undefined;
    return { cp, frameIdx: this.s.resumeFrameIdx };
  }

  /** @internal */
  setResume(cp: Checkpoint, frameIdx: number): void {
    this.s.resumeCP = cp;
    this.s.resumeFrameIdx = frameIdx;
  }

  /** @internal */
  emitCheckpoint(
    relPos: number,
    startMode: number,
    mode: number,
    stackBuf: Uint8Array,
    stackBase: number,
    sp: number,
  ): boolean {
    const s = this.s;
    const absPos = this.base + relPos;
    s.fillGap(absPos);
    s.flushAll();
    if (s.stop) return false;
    if (!s.cpActive || s.cpSuppress > 0) return true;
    const cp = Checkpoint._fromVM(startMode, mode, stackBuf, stackBase, sp, s.activeEmbeds);
    if (s.fnCP !== undefined && s.fnCP(absPos, cp) === false) {
      s.stop = true;
      return false;
    }
    return true;
  }

  /** Emits a token for range [start, end) relative to the current scanner slice. */
  emit(start: number, end: number, kind: TokenKind): void {
    if (start < end) {
      this.s.emitBound(this.base, this.limit, start, end, kind);
    }
  }

  /** Looks up a Grammar by canonical name or alias in the active Registry. */
  lookup(name: string): Grammar | undefined {
    if (this.s.reg === undefined || name === "") {
      return undefined;
    }
    return this.s.reg.lookup(name);
  }

  /** Delegates src.slice(start, end) to grammar with fallbackKind for unmatched gaps or fallback. */
  embed(
    src: string,
    start: number,
    end: number,
    grammar: Grammar | undefined,
    fallbackKind: TokenKind,
  ): void {
    this.embedOpt(src, start, end, grammar?.scan, fallbackKind);
  }

  /** @internal Delegates src.slice(start, end) to scan; tracks frame if provided, else suppresses checkpoints. */
  embedOpt(
    src: string,
    start: number,
    end: number,
    scan: ScanFunc | undefined,
    fallbackKind: TokenKind,
    resumed = false,
    frame?: EmbedFrame,
  ): void {
    const s = this.s;
    if (s.stop || start >= end) {
      return;
    }
    const clampedStart = start < 0 ? 0 : start;
    const clampedEnd = end > src.length ? src.length : end;
    if (clampedStart >= clampedEnd) {
      return;
    }
    let absStart = this.base + clampedStart;
    let absEnd = this.base + clampedEnd;
    if (absEnd > this.limit) {
      absEnd = this.limit;
    }
    if (absStart < s.lastEnd) {
      absStart = s.lastEnd;
    }
    if (absStart >= absEnd) {
      return;
    }

    s.fillGap(absStart);
    if (scan === undefined || s.depth >= MAX_EMBED_DEPTH) {
      s.emitRaw(absStart, absEnd, fallbackKind);
      s.lastEnd = absEnd;
      return;
    }

    const prevKind = s.defaultKind;
    s.defaultKind = fallbackKind;
    s.depth++;
    if (frame !== undefined) {
      s.activeEmbeds.push(frame);
    } else {
      s.cpSuppress++;
    }
    try {
      const child = new Emitter(s, absStart, absEnd, resumed);
      scan(src.slice(clampedStart, clampedEnd), child);
    } finally {
      if (frame !== undefined) {
        s.activeEmbeds.pop();
      } else {
        s.cpSuppress--;
      }
      s.depth--;
      s.fillGap(absEnd);
      s.defaultKind = prevKind;
    }
  }
}

function runScan(
  src: string,
  grammar: Grammar | undefined,
  reg: Registry | undefined,
  dst: Token[] | undefined,
  fnEach: ((tok: Token) => void) | undefined,
  fnWhile: ((tok: Token) => boolean) | undefined,
  fnSpan?: (start: number, end: number, kind: TokenKind) => void,
): void {
  if (src.length === 0) {
    return;
  }
  const s = new Sink(reg, src.length, dst, fnEach, fnWhile, fnSpan);
  if (grammar !== undefined) {
    const root = new Emitter(s, 0, src.length);
    grammar.scan(src, root);
  }
  s.finish();
}

/** Internal zero-allocation span streamer used by built-in renderers. */
export function eachSpan(
  src: string,
  grammar: Grammar | undefined,
  reg: Registry | undefined,
  fn: (start: number, end: number, kind: TokenKind) => void,
): void {
  if (src.length === 0) {
    return;
  }
  runScan(src, grammar, reg, undefined, undefined, undefined, fn);
}

/** Streams tokens for src using grammar (and reg for embedded sub-languages). */
export function eachToken(
  src: string,
  grammar: Grammar | undefined,
  reg: Registry | undefined,
  fn: (tok: Token) => void,
): void {
  if (src.length === 0) {
    return;
  }
  runScan(src, grammar, reg, undefined, fn, undefined);
}

/** Streams tokens while fn returns true, stopping early on false. */
export function eachTokenWhile(
  src: string,
  grammar: Grammar | undefined,
  reg: Registry | undefined,
  fn: (tok: Token) => boolean,
): void {
  if (src.length === 0) {
    return;
  }
  runScan(src, grammar, reg, undefined, undefined, fn);
}

/** Appends tokens for src onto dst and returns dst. */
export function tokenizeInto(
  dst: Token[],
  src: string,
  grammar: Grammar | undefined,
  reg: Registry | undefined,
): Token[] {
  if (src.length === 0) {
    return dst;
  }
  runScan(src, grammar, reg, dst, undefined, undefined);
  return dst;
}

/** Tokenizes src into a newly allocated array of tokens. */
export function tokenize(
  src: string,
  grammar: Grammar | undefined,
  reg: Registry | undefined,
): Token[] {
  if (src.length === 0) {
    return [];
  }
  const dst: Token[] = [];
  runScan(src, grammar, reg, dst, undefined, undefined);
  return dst;
}

/**
 * Incrementally scans tail (starting at baseOffset in the full document)
 * resuming from checkpoint, emitting tokens with absolute offsets.
 * onCheckpoint is called at each safe line start after a newline; returning
 * false stops scanning immediately with all prior tokens delivered.
 */
export function scanFrom(
  tail: string,
  baseOffset: number,
  checkpoint: Checkpoint,
  grammar: Grammar | undefined,
  reg: Registry | undefined,
  onToken: (tok: Token) => void,
  onCheckpoint?: (offset: number, cp: Checkpoint) => boolean | void,
): void {
  if (tail.length === 0 || baseOffset < 0) {
    return;
  }
  const limit = baseOffset + tail.length;
  const s = new Sink(reg, limit, undefined, onToken, undefined, undefined, baseOffset, onCheckpoint, checkpoint);
  if (grammar !== undefined) {
    const root = new Emitter(s, baseOffset, limit, baseOffset > 0);
    grammar.scan(tail, root);
  }
  s.finish();
}
