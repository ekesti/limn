import {
  bytesFromRangeMask,
  type PatNode,
  type RangeMask,
  rangeMaskFromPredicate,
} from "../ir.ts";

/** Mutable 256-byte membership table used during FIRST-byte static analysis. */
type ByteSet = Uint8Array;

function emptySet(): ByteSet {
  return new Uint8Array(256);
}

function fullSet(): ByteSet {
  const s = new Uint8Array(256);
  s.fill(1);
  return s;
}

function setFromMask(mask: RangeMask): ByteSet {
  const s = new Uint8Array(256);
  for (const b of bytesFromRangeMask(mask)) s[b] = 1;
  return s;
}

function maskFromSet(s: ByteSet): RangeMask {
  return rangeMaskFromPredicate((b) => s[b] !== 0);
}

function unionInto(dst: ByteSet, src: ByteSet): void {
  for (let b = 0; b < 256; b++) {
    if (src[b]) dst[b] = 1;
  }
}

function unionIntersectInto(dst: ByteSet, src: ByteSet, allowed: ByteSet): void {
  for (let b = 0; b < 256; b++) {
    if (src[b] && allowed[b]) dst[b] = 1;
  }
}

function intersectInto(dst: ByteSet, mask: ByteSet): void {
  for (let b = 0; b < 256; b++) {
    if (!mask[b]) dst[b] = 0;
  }
}

function subtractInto(dst: ByteSet, excluded: ByteSet): void {
  for (let b = 0; b < 256; b++) {
    if (excluded[b]) dst[b] = 0;
  }
}

function addFoldByte(dst: ByteSet, b: number): void {
  dst[b & 0xff] = 1;
  if (b >= 65 && b <= 90) dst[b + 32] = 1;
  else if (b >= 97 && b <= 122) dst[b - 32] = 1;
}

export interface FirstInfo {
  readonly bytes: ByteSet;
  readonly nullable: boolean;
}

const ZERO_WIDTH_KINDS = new Set<PatNode["p"]>([
  "mark",
  "emit",
  "emitTable",
  "embed",
  "tableHas",
  "lineContLimit",
  "setLimit",
]);

/**
 * Returns the set of bytes for which `node` is GUARANTEED to succeed after inspecting
 * only the single current byte (used to soundly narrow `notLook(node)`).
 */
function guaranteedSingleByteMatches(node: PatNode): ByteSet | undefined {
  switch (node.p) {
    case "cls":
      return setFromMask(node.mask);
    case "lit": {
      if (node.s.length !== 1) return undefined;
      const s = emptySet();
      const b = node.s.charCodeAt(0) & 0xff;
      if (node.fold) addFoldByte(s, b);
      else s[b] = 1;
      return s;
    }
    case "span":
      return (node.min ?? 0) === 1 ? setFromMask(node.mask) : undefined;
    case "choice": {
      let any = false;
      const out = emptySet();
      for (const alt of node.alts) {
        const sub = guaranteedSingleByteMatches(alt);
        if (sub) {
          unionInto(out, sub);
          any = true;
        }
      }
      return any ? out : undefined;
    }
    case "token":
    case "embedBody":
      return guaranteedSingleByteMatches(node.body);
    case "seq": {
      let found: PatNode | undefined;
      for (const item of node.items) {
        if (ZERO_WIDTH_KINDS.has(item.p)) continue;
        if (found) return undefined;
        found = item;
      }
      return found ? guaranteedSingleByteMatches(found) : undefined;
    }
    default:
      return undefined;
  }
}

/** Computes the sound over-approximation of FIRST bytes and nullability for a `PatNode`. */
export function analyzeFirst(node: PatNode): FirstInfo {
  switch (node.p) {
    case "lit": {
      if (node.s.length === 0) return { bytes: emptySet(), nullable: true };
      const bytes = emptySet();
      const b = node.s.charCodeAt(0) & 0xff;
      if (node.fold) addFoldByte(bytes, b);
      else bytes[b] = 1;
      return { bytes, nullable: false };
    }
    case "cls":
      return { bytes: setFromMask(node.mask), nullable: false };
    case "span":
      return {
        bytes: setFromMask(node.mask),
        nullable: (node.min ?? 0) === 0,
      };
    case "anyUtf8":
      return { bytes: fullSet(), nullable: false };
    case "stdNum": {
      const bytes = emptySet();
      for (let b = 48; b <= 57; b++) bytes[b] = 1;
      bytes[46] = 1; // '.'
      return { bytes, nullable: false };
    }
    case "scanEscape": {
      const bytes = emptySet();
      bytes[92] = 1; // '\\'
      return { bytes, nullable: false };
    }
    case "skipToLimit":
    case "balanced":
    case "until":
    case "scanFenceClose":
    case "scanDelimClose":
    case "scanInlineClose":
    case "scanLineClose":
    case "scanIndentBlock":
      return { bytes: fullSet(), nullable: true };
    case "assert":
    case "mark":
    case "emit":
    case "emitTable":
    case "embed":
    case "tableHas":
    case "lineContLimit":
    case "setLimit":
    case "look":
      return { bytes: emptySet(), nullable: true };
    case "token":
    case "embedBody":
      return analyzeFirst(node.body);
    case "opt": {
      const f = analyzeFirst(node.item);
      return { bytes: f.bytes, nullable: true };
    }
    case "repeat": {
      const f = analyzeFirst(node.item);
      return {
        bytes: f.bytes,
        nullable: (node.min ?? 0) === 0 || f.nullable,
      };
    }
    case "choice": {
      const bytes = emptySet();
      let nullable = false;
      for (const alt of node.alts) {
        const f = analyzeFirst(alt);
        unionInto(bytes, f.bytes);
        if (f.nullable) nullable = true;
      }
      return { bytes, nullable };
    }
    case "seq": {
      const allowed = fullSet();
      const out = emptySet();
      let nullable = true;
      for (const item of node.items) {
        if (!nullable) break;
        if (item.p === "look") {
          if (!item.neg) {
            const lf = analyzeFirst(item.item);
            if (!lf.nullable) intersectInto(allowed, lf.bytes);
          } else {
            const ex = guaranteedSingleByteMatches(item.item);
            if (ex) subtractInto(allowed, ex);
          }
          continue;
        }
        const f = analyzeFirst(item);
        unionIntersectInto(out, f.bytes, allowed);
        if (!f.nullable) nullable = false;
      }
      return { bytes: out, nullable };
    }
  }
}

/** Infers the canonical `RangeMask` of trigger bytes that can start a match of `node`. */
export function inferFirstMask(node: PatNode): RangeMask {
  const f = analyzeFirst(node);
  return maskFromSet(f.bytes);
}
