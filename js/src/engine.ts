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

  private readonly dst: Token[] | undefined;
  private readonly fnEach: ((tok: Token) => void) | undefined;
  private readonly fnWhile: ((tok: Token) => boolean) | undefined;
  private readonly fnSpan:
    | ((start: number, end: number, kind: TokenKind) => void)
    | undefined;

  constructor(
    reg: Registry | undefined,
    srcLen: number,
    dst: Token[] | undefined,
    fnEach: ((tok: Token) => void) | undefined,
    fnWhile: ((tok: Token) => boolean) | undefined,
    fnSpan?: (start: number, end: number, kind: TokenKind) => void,
  ) {
    this.reg = reg;
    this.srcLen = srcLen;
    this.dst = dst;
    this.fnEach = fnEach;
    this.fnWhile = fnWhile;
    this.fnSpan = fnSpan;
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

  finish(): void {
    if (!this.stop && this.lastEnd < this.srcLen) {
      this.pushToken(this.lastEnd, this.srcLen, this.defaultKind);
      this.lastEnd = this.srcLen;
    }
    if (!this.stop && this.hasPending) {
      this.flushPending();
    }
  }
}

/** Receives non-overlapping tokens from a scanner and forwards them to the engine. */
export class Emitter {
  private readonly s: Sink;
  private readonly base: number;
  private readonly limit: number;

  /** @internal */
  constructor(s: Sink, base: number, limit: number) {
    this.s = s;
    this.base = base;
    this.limit = limit;
  }

  /** Reports whether the consumer requested early termination (from eachTokenWhile). */
  stopped(): boolean {
    return this.s.stop;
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
    this.embedScan(src, start, end, grammar?.scan, fallbackKind);
  }

  /** @internal Delegates src.slice(start, end) to scan with fallbackKind for unmatched gaps or fallback. */
  embedScan(
    src: string,
    start: number,
    end: number,
    scan: ScanFunc | undefined,
    fallbackKind: TokenKind,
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
    const child = new Emitter(s, absStart, absEnd);
    scan(src.slice(clampedStart, clampedEnd), child);
    s.depth--;
    s.fillGap(absEnd);
    s.defaultKind = prevKind;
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
