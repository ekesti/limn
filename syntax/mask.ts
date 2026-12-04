/**
 * Canonical sorted inclusive byte-range mask (`[lo0, hi0, lo1, hi1, ...]`, each charCode in 0..255).
 * Every runtime decodes this into a 256-bit mask (`[4]u64` in Go/Rust/Zig, `Uint8Array(256)` in TS).
 */
export type RangeMask = string;

/** Flat 256-byte membership table (0 or 1 per byte value). */
export type ByteMask = Uint8Array;

export function emptyByteMask(): ByteMask {
  return new Uint8Array(256);
}

export function fullByteMask(): ByteMask {
  const s = new Uint8Array(256);
  s.fill(1);
  return s;
}

export function singleByteMask(b: number): ByteMask {
  const m = new Uint8Array(256);
  m[b & 0xff] = 1;
  return m;
}

export function hasAnyByte(m: ByteMask): boolean {
  for (let i = 0; i < 256; i++) {
    if (m[i]) return true;
  }
  return false;
}

export function rangeMaskFromPredicate(pred: (b: number) => boolean): RangeMask {
  let out = "";
  let b = 0;
  while (b < 256) {
    if (!pred(b)) {
      b++;
      continue;
    }
    const lo = b;
    while (b + 1 < 256 && pred(b + 1)) b++;
    out += String.fromCharCode(lo, b);
    b++;
  }
  return out;
}

export function rangeMaskFromMask(bits: ByteMask): RangeMask {
  return rangeMaskFromPredicate((b) => bits[b] !== 0);
}

export function rangeMaskFromBytes(s: string): RangeMask {
  const arr = new Uint8Array(256);
  for (let i = 0; i < s.length; i++) arr[s.charCodeAt(i) & 0xff] = 1;
  return rangeMaskFromMask(arr);
}

export function byteMaskFromRangeMask(mask: RangeMask): ByteMask {
  const out = new Uint8Array(256);
  for (let i = 0; i + 1 < mask.length; i += 2) {
    const lo = mask.charCodeAt(i) & 0xff;
    const hi = mask.charCodeAt(i + 1) & 0xff;
    out.fill(1, lo, hi + 1);
  }
  return out;
}

export function rangeMaskHas(mask: RangeMask, byte: number): boolean {
  const b = byte & 0xff;
  for (let i = 0; i + 1 < mask.length; i += 2) {
    const lo = mask.charCodeAt(i) & 0xff;
    const hi = mask.charCodeAt(i + 1) & 0xff;
    if (b < lo) return false;
    if (b <= hi) return true;
  }
  return false;
}

export function forEachRangeMaskByte(
  mask: RangeMask,
  fn: (byte: number) => void,
): void {
  for (let i = 0; i + 1 < mask.length; i += 2) {
    const lo = mask.charCodeAt(i) & 0xff;
    const hi = mask.charCodeAt(i + 1) & 0xff;
    for (let b = lo; b <= hi; b++) fn(b);
  }
}

export function invertRangeMask(mask: RangeMask): RangeMask {
  const bits = byteMaskFromRangeMask(mask);
  return rangeMaskFromPredicate((b) => bits[b] === 0);
}

export function unionRangeMask(a: RangeMask, b: RangeMask): RangeMask {
  const bits = byteMaskFromRangeMask(a);
  for (let i = 0; i + 1 < b.length; i += 2) {
    bits.fill(1, b.charCodeAt(i) & 0xff, (b.charCodeAt(i + 1) & 0xff) + 1);
  }
  return rangeMaskFromMask(bits);
}

export function subtractRangeMask(a: RangeMask, b: RangeMask): RangeMask {
  const bits = byteMaskFromRangeMask(a);
  for (let i = 0; i + 1 < b.length; i += 2) {
    bits.fill(0, b.charCodeAt(i) & 0xff, (b.charCodeAt(i + 1) & 0xff) + 1);
  }
  return rangeMaskFromMask(bits);
}

export function unionByteMask(dst: ByteMask, src: ByteMask): void {
  for (let i = 0; i < 256; i++) {
    if (src[i]) dst[i] = 1;
  }
}

export function unionIntersectByteMask(
  dst: ByteMask,
  src: ByteMask,
  allowed: ByteMask,
): void {
  for (let i = 0; i < 256; i++) {
    if (src[i] && allowed[i]) dst[i] = 1;
  }
}

export function intersectByteMask(dst: ByteMask, mask: ByteMask): void {
  for (let i = 0; i < 256; i++) {
    if (!mask[i]) dst[i] = 0;
  }
}

export function subtractByteMask(dst: ByteMask, excluded: ByteMask): void {
  for (let i = 0; i < 256; i++) {
    if (excluded[i]) dst[i] = 0;
  }
}

/** ASCII case-insensitive byte comparison when `fold` is true. */
export function sameByte(a: number, b: number, fold: boolean): boolean {
  if (a === b) return true;
  if (!fold) return false;
  return (a | 32) === (b | 32) && (a | 32) >= 97 && (a | 32) <= 122;
}

/** Sets `b` (and its ASCII opposite-case twin) in a `ByteMask`. */
export function addFoldByte(dst: ByteMask, b: number): void {
  const c = b & 0xff;
  dst[c] = 1;
  if (c >= 65 && c <= 90) dst[c + 32] = 1;
  else if (c >= 97 && c <= 122) dst[c - 32] = 1;
}

/** Invokes `fn` with `b`, and when `fold` is true also its ASCII opposite-case twin. */
export function forEachFoldByte(
  b: number,
  fold: boolean,
  fn: (c: number) => void,
): void {
  const c = b & 0xff;
  fn(c);
  if (fold) {
    if (c >= 65 && c <= 90) fn(c + 32);
    else if (c >= 97 && c <= 122) fn(c - 32);
  }
}
