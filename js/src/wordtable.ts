import { TokenKind } from "./token.js";

/** Associates a whitespace-separated list of words with a TokenKind. */
export interface WordGroup {
  readonly kind: TokenKind;
  readonly words: string;
}

/**
 * Compact lookup table for language keywords, types, and constants,
 * with an ASCII first-byte length bitmask to fast-reject non-keywords without slicing.
 */
export class WordTable {
  private readonly words = new Map<string, TokenKind>();
  private readonly lenMask = new Uint32Array(128);
  private readonly maxLen: number = 0;
  private readonly foldCase: boolean;

  constructor(foldCase: boolean, ...groups: readonly WordGroup[]) {
    this.foldCase = foldCase;
    let maxLen = 0;

    for (const g of groups) {
      if (g.kind === TokenKind.Plain || g.words === "") {
        continue;
      }
      const parts = g.words.trim().split(/\s+/);
      for (const raw of parts) {
        if (raw === "") continue;
        const word = foldCase ? raw.toLowerCase() : raw;
        this.words.set(word, g.kind);
        const n = word.length;
        if (n > maxLen) {
          maxLen = n;
        }
        if (n < 32) {
          const c0 = word.charCodeAt(0);
          if (c0 < 128) {
            this.lenMask[c0] |= 1 << n;
            if (foldCase && c0 >= 97 && c0 <= 122) {
              this.lenMask[c0 - 32] |= 1 << n;
            }
          }
        }
      }
    }

    this.maxLen = maxLen;
  }

  /** Reports whether the table contains no words. */
  isEmpty(): boolean {
    return this.words.size === 0;
  }

  /** Returns the TokenKind for word, or TokenKind.Plain if absent. */
  lookup(word: string): TokenKind {
    const n = word.length;
    if (n === 0 || n > this.maxLen) {
      return TokenKind.Plain;
    }
    const c0 = word.charCodeAt(0);
    if (n < 32 && c0 < 128 && (this.lenMask[c0] & (1 << n)) === 0) {
      return TokenKind.Plain;
    }
    const key = this.foldCase ? word.toLowerCase() : word;
    return this.words.get(key) ?? TokenKind.Plain;
  }

  /** Returns the TokenKind for src.slice(start, end), avoiding allocation on length-mask miss. */
  lookupSpan(src: string, start: number, end: number): TokenKind {
    const n = end - start;
    if (n <= 0 || n > this.maxLen) {
      return TokenKind.Plain;
    }
    const c0 = src.charCodeAt(start);
    if (n < 32 && c0 < 128 && (this.lenMask[c0] & (1 << n)) === 0) {
      return TokenKind.Plain;
    }
    const word = src.slice(start, end);
    return (
      this.words.get(this.foldCase ? word.toLowerCase() : word) ??
      TokenKind.Plain
    );
  }
}
