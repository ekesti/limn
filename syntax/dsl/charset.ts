import {
  invertRangeMask,
  type RangeMask,
  rangeMaskFromBytes,
  rangeMaskFromPredicate,
  subtractRangeMask,
  unionRangeMask,
} from "../../tools/compiler/ir.ts";

export type CharSetInput = CharSet | string;

function toMask(input: CharSetInput): RangeMask {
  return typeof input === "string" ? rangeMaskFromBytes(input) : input.mask;
}

/**
 * Immutable 256-byte character set backed by a canonical sorted inclusive
 * byte-range mask. Replaces `CCBit`, `extraContBytes`, `stopBytes`, etc.
 */
export class CharSet {
  readonly mask: RangeMask;

  constructor(mask: RangeMask) {
    this.mask = mask;
  }

  /** Returns the union of this set with one or more sets or byte strings. */
  union(...others: readonly CharSetInput[]): CharSet {
    let m = this.mask;
    for (const o of others) m = unionRangeMask(m, toMask(o));
    return new CharSet(m);
  }

  /** Returns this set with all bytes from `others` removed. */
  exclude(...others: readonly CharSetInput[]): CharSet {
    let m = this.mask;
    for (const o of others) m = subtractRangeMask(m, toMask(o));
    return new CharSet(m);
  }

  /** Returns the 256-byte complement of this set. */
  invert(): CharSet {
    return new CharSet(invertRangeMask(this.mask));
  }

  /** Returns true when no bytes belong to this set. */
  isEmpty(): boolean {
    return this.mask.length === 0;
  }
}

const CS_EMPTY = new CharSet("");
const CS_ANY = new CharSet(rangeMaskFromPredicate(() => true));
const CS_ASCII = new CharSet(rangeMaskFromPredicate((b) => b < 0x80));
const CS_NON_ASCII = new CharSet(rangeMaskFromPredicate((b) => b >= 0x80));
const CS_UPPER = new CharSet(rangeMaskFromPredicate((b) => b >= 65 && b <= 90));
const CS_LOWER = new CharSet(rangeMaskFromPredicate((b) => b >= 97 && b <= 122));
const CS_ALPHA = CS_UPPER.union(CS_LOWER);
const CS_DIGIT = new CharSet(rangeMaskFromPredicate((b) => b >= 48 && b <= 57));
const CS_HEX = CS_DIGIT.union("abcdefABCDEF");
const CS_ALNUM = CS_ALPHA.union(CS_DIGIT);
const CS_WS = new CharSet(rangeMaskFromBytes(" \t"));
const CS_ALL_WS = new CharSet(rangeMaskFromBytes(" \t\r\n"));
const CS_NON_SPACE = CS_ALL_WS.invert();
const CS_IDENT_START = CS_ALPHA.union("_", CS_NON_ASCII);
const CS_IDENT_CONT = CS_ALNUM.union("_", CS_NON_ASCII);
const CS_HYPHEN_IDENT = CS_IDENT_CONT.union("-");

function byteOf(v: string | number): number {
  if (typeof v === "number") return v & 0xff;
  if (v.length !== 1) {
    throw new Error(`cs.range expects single-byte strings, got ${JSON.stringify(v)}`);
  }
  return v.charCodeAt(0) & 0xff;
}

/** Predefined character sets and algebraic constructors. */
export const cs = {
  empty: CS_EMPTY,
  any: CS_ANY,
  ascii: CS_ASCII,
  nonAscii: CS_NON_ASCII,
  upper: CS_UPPER,
  lower: CS_LOWER,
  alpha: CS_ALPHA,
  digit: CS_DIGIT,
  hex: CS_HEX,
  alnum: CS_ALNUM,
  ws: CS_WS,
  allWs: CS_ALL_WS,
  nonSpace: CS_NON_SPACE,
  identStart: CS_IDENT_START,
  identCont: CS_IDENT_CONT,
  hyphenIdent: CS_HYPHEN_IDENT,

  /** Creates a character set containing each byte in `bytes`. */
  of(bytes: string): CharSet {
    return new CharSet(rangeMaskFromBytes(bytes));
  },

  /** Creates a character set containing all bytes NOT in `bytes`. */
  not(bytes: string): CharSet {
    return new CharSet(invertRangeMask(rangeMaskFromBytes(bytes)));
  },

  /** Creates a character set containing all bytes in inclusive range `[lo, hi]`. */
  range(lo: string | number, hi: string | number): CharSet {
    const a = byteOf(lo);
    const b = byteOf(hi);
    if (a > b) throw new Error(`cs.range: lo (${a}) > hi (${b})`);
    return new CharSet(rangeMaskFromPredicate((x) => x >= a && x <= b));
  },

  /** Returns the union of all given character sets and byte strings. */
  union(...parts: readonly CharSetInput[]): CharSet {
    return CS_EMPTY.union(...parts);
  },
} as const;
