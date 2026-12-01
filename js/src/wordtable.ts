import { TokenKind } from "./token.js";

/** Associates a whitespace-separated list of words with a TokenKind. */
export interface WordGroup {
  readonly kind: TokenKind;
  readonly words: string;
}

function toAsciiLower(c: number): number {
  return c >= 65 && c <= 90 ? c + 32 : c;
}

function mixWordTag(tag: number): number {
  let h = tag >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  return (h ^ (h >>> 15)) >>> 0;
}

function spanEquals(src: string, start: number, word: string, fold: boolean): boolean {
  const n = word.length;
  if (!fold) {
    for (let i = 0; i < n; i++) {
      if (src.charCodeAt(start + i) !== word.charCodeAt(i)) return false;
    }
    return true;
  }
  for (let i = 0; i < n; i++) {
    if (toAsciiLower(src.charCodeAt(start + i)) !== word.charCodeAt(i)) return false;
  }
  return true;
}

/**
 * Compact open-addressed lookup table for language keywords, types, and constants,
 * performing zero string allocations on both hits and misses.
 */
export class WordTable {
  private readonly slotTag: Int32Array;
  private readonly slotKind: Uint8Array;
  private readonly slotWord: string[];
  private readonly mask: number;
  readonly lenMask = new Uint32Array(128);
  readonly minFirst: number = 0x10000;
  readonly maxFirst: number = 0;
  private readonly maxLen: number = 0;
  private readonly foldCase: boolean;

  constructor(foldCase: boolean, ...groups: readonly WordGroup[]) {
    this.foldCase = foldCase;
    const entries = new Map<string, TokenKind>();

    for (const g of groups) {
      if (g.kind === TokenKind.Plain || g.words === "") {
        continue;
      }
      const parts = g.words.trim().split(/\s+/);
      for (const raw of parts) {
        if (raw === "" || raw.length > 255) continue;
        const word = foldCase ? raw.toLowerCase() : raw;
        entries.set(word, g.kind);
      }
    }

    if (entries.size === 0) {
      this.slotTag = new Int32Array(0);
      this.slotKind = new Uint8Array(0);
      this.slotWord = [];
      this.mask = 0;
      return;
    }

    let size = 16;
    while (size < Math.floor((entries.size * 5) / 2)) {
      size <<= 1;
    }
    const mask = size - 1;
    const slotTag = new Int32Array(size);
    const slotKind = new Uint8Array(size);
    const slotWord = new Array<string>(size);
    let maxLen = 0;
    let minFirst = 0x10000;
    let maxFirst = 0;

    for (const [word, kind] of entries) {
      const n = word.length;
      if (n > maxLen) maxLen = n;
      const c0 = word.charCodeAt(0);
      if (c0 < minFirst) minFirst = c0;
      if (c0 > maxFirst) maxFirst = c0;
      if (c0 < 128) {
        const bit = n < 32 ? 1 << n : 1;
        this.lenMask[c0] |= bit;
        if (foldCase && c0 >= 97 && c0 <= 122) {
          const up = c0 - 32;
          this.lenMask[up] |= bit;
          if (up < minFirst) minFirst = up;
          if (up > maxFirst) maxFirst = up;
        }
      }
      const cm = word.charCodeAt(n >> 1);
      const cl = word.charCodeAt(n - 1);
      const tag = ((c0 & 0xff) | ((cm & 0xff) << 8) | ((cl & 0xff) << 16) | (n << 24)) | 0;
      let idx = mixWordTag(tag) & mask;
      while (slotTag[idx]! !== 0) {
        idx = (idx + 1) & mask;
      }
      slotTag[idx] = tag;
      slotKind[idx] = kind;
      slotWord[idx] = word;
    }

    this.slotTag = slotTag;
    this.slotKind = slotKind;
    this.slotWord = slotWord;
    this.mask = mask;
    this.maxLen = maxLen;
    this.minFirst = minFirst;
    this.maxFirst = maxFirst;
  }

  /** Returns the TokenKind for word, or TokenKind.Plain if absent. */
  lookup(word: string): TokenKind {
    return this.lookupSpan(word, 0, word.length);
  }

  /** Returns the TokenKind for src.slice(start, end) with zero string allocation. */
  lookupSpan(src: string, start: number, end: number): TokenKind {
    const n = end - start;
    if (n <= 0 || n > this.maxLen) {
      return TokenKind.Plain;
    }
    let c0 = src.charCodeAt(start);
    if (n < 32 && c0 < 128 && (this.lenMask[c0]! & (1 << n)) === 0) {
      return TokenKind.Plain;
    }
    let cm = src.charCodeAt(start + (n >> 1));
    let cl = src.charCodeAt(end - 1);
    const fold = this.foldCase;
    if (fold) {
      if (c0 >= 65 && c0 <= 90) c0 += 32;
      if (cm >= 65 && cm <= 90) cm += 32;
      if (cl >= 65 && cl <= 90) cl += 32;
    }
    const tag = ((c0 & 0xff) | ((cm & 0xff) << 8) | ((cl & 0xff) << 16) | (n << 24)) | 0;
    const slotTag = this.slotTag;
    const mask = this.mask;
    let idx = mixWordTag(tag) & mask;
    while (true) {
      const st = slotTag[idx]!;
      if (st === 0) return TokenKind.Plain;
      if (st === tag) {
        if (n <= 3 && (c0 | cm | cl) < 128) {
          return this.slotKind[idx]! as TokenKind;
        }
        if (spanEquals(src, start, this.slotWord[idx]!, fold)) {
          return this.slotKind[idx]! as TokenKind;
        }
      }
      idx = (idx + 1) & mask;
    }
  }
}
