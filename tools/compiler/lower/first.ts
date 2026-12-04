import {
  type ByteMask,
  byteMaskFromRangeMask,
  type PatNode,
  type RangeMask,
  rangeMaskFromMask,
  unionByteMask,
} from "../ir.ts";

function fullByteMask(): ByteMask {
  return new Uint8Array(256).fill(1);
}

function unionIntersectInto(dst: ByteMask, src: ByteMask, allowed: ByteMask): void {
  for (let b = 0; b < 256; b++) {
    if (src[b] && allowed[b]) dst[b] = 1;
  }
}

function intersectInto(dst: ByteMask, mask: ByteMask): void {
  for (let b = 0; b < 256; b++) {
    if (!mask[b]) dst[b] = 0;
  }
}

function subtractInto(dst: ByteMask, excluded: ByteMask): void {
  for (let b = 0; b < 256; b++) {
    if (excluded[b]) dst[b] = 0;
  }
}

function addFoldByte(dst: ByteMask, b: number): void {
  dst[b & 0xff] = 1;
  if (b >= 65 && b <= 90) dst[b + 32] = 1;
  else if (b >= 97 && b <= 122) dst[b - 32] = 1;
}

export interface FirstInfo {
  readonly bytes: ByteMask;
  readonly nullable: boolean;
}

const ZERO_WIDTH_KINDS = new Set<PatNode["p"]>([
  "mark",
  "emit",
  "emitTable",
  "embed",
  "setLimit",
]);

/**
 * Returns the set of bytes for which `node` is GUARANTEED to succeed after inspecting
 * only the single current byte (used to soundly narrow `notLook(node)`).
 */
function guaranteedSingleByteMatches(node: PatNode): ByteMask | undefined {
  switch (node.p) {
    case "cls":
      return byteMaskFromRangeMask(node.mask);
    case "lit": {
      if (node.s.length !== 1) return undefined;
      const s = new Uint8Array(256);
      const b = node.s.charCodeAt(0) & 0xff;
      if (node.fold) addFoldByte(s, b);
      else s[b] = 1;
      return s;
    }
    case "span":
      return (node.min ?? 0) === 1 ? byteMaskFromRangeMask(node.mask) : undefined;
    case "choice": {
      let any = false;
      const out = new Uint8Array(256);
      for (const alt of node.alts) {
        const sub = guaranteedSingleByteMatches(alt);
        if (sub) {
          unionByteMask(out, sub);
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
      if (node.s.length === 0) return { bytes: new Uint8Array(256), nullable: true };
      const bytes = new Uint8Array(256);
      const b = node.s.charCodeAt(0) & 0xff;
      if (node.fold) addFoldByte(bytes, b);
      else bytes[b] = 1;
      return { bytes, nullable: false };
    }
    case "cls":
      return { bytes: byteMaskFromRangeMask(node.mask), nullable: false };
    case "span":
      return {
        bytes: byteMaskFromRangeMask(node.mask),
        nullable: (node.min ?? 0) === 0,
      };
    case "anyUtf8":
      return { bytes: fullByteMask(), nullable: false };
    case "stdNum": {
      const bytes = new Uint8Array(256);
      for (let b = 48; b <= 57; b++) bytes[b] = 1;
      bytes[46] = 1; // '.'
      return { bytes, nullable: false };
    }
    case "scanEscape": {
      const bytes = new Uint8Array(256);
      bytes[92] = 1; // '\\'
      return { bytes, nullable: false };
    }
    case "balanced":
    case "until":
    case "scanFenceClose":
    case "scanDelimClose":
    case "scanLineClose":
    case "scanIndentBlock":
      return { bytes: fullByteMask(), nullable: true };
    case "assert":
    case "mark":
    case "emit":
    case "emitTable":
    case "embed":
    case "setLimit":
    case "look":
      return { bytes: new Uint8Array(256), nullable: true };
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
      const bytes = new Uint8Array(256);
      let nullable = false;
      for (const alt of node.alts) {
        const f = analyzeFirst(alt);
        unionByteMask(bytes, f.bytes);
        if (f.nullable) nullable = true;
      }
      return { bytes, nullable };
    }
    case "seq": {
      const allowed = fullByteMask();
      const out = new Uint8Array(256);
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
  return rangeMaskFromMask(f.bytes);
}
