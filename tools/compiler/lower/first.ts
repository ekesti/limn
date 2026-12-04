import {
  addFoldByte,
  type ByteMask,
  byteMaskFromRangeMask,
  emptyByteMask,
  fullByteMask,
  intersectByteMask,
  type RangeMask,
  rangeMaskFromMask,
  subtractByteMask,
  unionByteMask,
  unionIntersectByteMask,
} from "../../../syntax/mask.ts";
import type { PatNode } from "../ir.ts";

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
      const s = emptyByteMask();
      const b = node.s.charCodeAt(0) & 0xff;
      if (node.fold) addFoldByte(s, b);
      else s[b] = 1;
      return s;
    }
    case "span":
      return (node.min ?? 0) === 1 ? byteMaskFromRangeMask(node.mask) : undefined;
    case "choice": {
      let any = false;
      const out = emptyByteMask();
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
      if (node.s.length === 0) return { bytes: emptyByteMask(), nullable: true };
      const bytes = emptyByteMask();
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
      const bytes = emptyByteMask();
      bytes.fill(1, 48, 58);
      bytes[46] = 1; // '.'
      return { bytes, nullable: false };
    }
    case "scanEscape": {
      const bytes = emptyByteMask();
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
      return { bytes: emptyByteMask(), nullable: true };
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
      const bytes = emptyByteMask();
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
      const out = emptyByteMask();
      let nullable = true;
      for (const item of node.items) {
        if (!nullable) break;
        if (item.p === "look") {
          if (!item.neg) {
            const lf = analyzeFirst(item.item);
            if (!lf.nullable) intersectByteMask(allowed, lf.bytes);
          } else {
            const ex = guaranteedSingleByteMatches(item.item);
            if (ex) subtractByteMask(allowed, ex);
          }
          continue;
        }
        const f = analyzeFirst(item);
        unionIntersectByteMask(out, f.bytes, allowed);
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
