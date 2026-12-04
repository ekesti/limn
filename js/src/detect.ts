import { decodeBase64 } from "./base64.js";
import type { Registry } from "./engine.js";
import {
  DETECT_CNT_STR,
  DETECT_FEAT_COUNT,
  DETECT_HASH_B64,
  DETECT_LANG_BIAS,
  DETECT_LANG_COUNT,
  DETECT_LANG_NAMES,
  DETECT_LANG_STR,
  DETECT_MAX_BYTES,
  DETECT_PREFIXES,
  DETECT_SHEBANGS,
  DETECT_WEIGHT_B64,
} from "./generated/detect.js";

const utf8Buf = new Uint8Array(DETECT_MAX_BYTES + 4);
const scoresBuf = new Int32Array(DETECT_LANG_COUNT);
const seenBuf = new Uint32Array((DETECT_FEAT_COUNT + 31) >>> 5);

const FNV32_OFFSET = 2166136261;

function fnv32Str(h: number, s: string): number {
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ (s.charCodeAt(i) & 0xff), 16777619);
  }
  return h >>> 0;
}

function fnv32Bytes(h: number, b: Uint8Array, start: number, end: number): number {
  for (let i = start; i < end; i++) {
    h = Math.imul(h ^ b[i]!, 16777619);
  }
  return h >>> 0;
}

function fnv32Byte(h: number, c: number): number {
  return Math.imul(h ^ c, 16777619) >>> 0;
}

const H_W = fnv32Str(FNV32_OFFSET, "W:");
const H_WA = fnv32Str(FNV32_OFFSET, "WA:");
const H_WB_DOT = fnv32Str(FNV32_OFFSET, "WB:.");
const H_WB_DCOLON = fnv32Str(FNV32_OFFSET, "WB:::");
const H_WB_COLON = fnv32Str(FNV32_OFFSET, "WB::");
const H_WB_ARROW = fnv32Str(FNV32_OFFSET, "WB:->");
const H_LW = fnv32Str(FNV32_OFFSET, "LW:");
const H_LW2 = fnv32Str(FNV32_OFFSET, "LW2:");
const H_LP = fnv32Str(FNV32_OFFSET, "LP:");
const H_P = fnv32Str(FNV32_OFFSET, "P:");
const H_S = fnv32Str(FNV32_OFFSET, "S:");
const H_T = fnv32Str(FNV32_OFFSET, "T:");

interface DetectTable {
  readonly hashes: Uint32Array;
  readonly offs: Uint16Array;
  readonly langs: Uint8Array;
  readonly weights: Int8Array;
}

let cachedTable: DetectTable | null = null;

function ensureTable(): DetectTable {
  if (cachedTable !== null) return cachedTable;
  const n = DETECT_FEAT_COUNT;
  const hashBytes = decodeBase64(DETECT_HASH_B64);
  const hashes = new Uint32Array(n);
  let hp = 0;
  let prevHash = 0;
  for (let i = 0; i < n; i++) {
    let dh = 0;
    let shift = 0;
    while (true) {
      const b = hashBytes[hp++]!;
      dh |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7;
    }
    prevHash = (prevHash + (dh >>> 0)) >>> 0;
    hashes[i] = prevHash;
  }

  const offs = new Uint16Array(n + 1);
  let cp = 0;
  let total = 0;
  for (let i = 0; i < n; i++) {
    offs[i] = total;
    let cnt = 0;
    let c = DETECT_CNT_STR.charCodeAt(cp++);
    while (c === 126) {
      cnt += 90;
      c = DETECT_CNT_STR.charCodeAt(cp++);
    }
    cnt += c < 92 ? c - 35 : c - 36;
    total += cnt;
  }
  offs[n] = total;

  const langs = new Uint8Array(total);
  let lp = 0;
  for (let i = 0; i < n; i++) {
    const start = offs[i]!;
    const end = offs[i + 1]!;
    let prevLang = -1;
    for (let j = start; j < end; j++) {
      let d = 0;
      let c = DETECT_LANG_STR.charCodeAt(lp++);
      while (c === 126) {
        d += 90;
        c = DETECT_LANG_STR.charCodeAt(lp++);
      }
      d += c < 92 ? c - 35 : c - 36;
      prevLang += d + 1;
      langs[j] = prevLang;
    }
  }

  const wBytes = decodeBase64(DETECT_WEIGHT_B64);
  const weights = new Int8Array(wBytes.buffer, wBytes.byteOffset, wBytes.byteLength);
  cachedTable = { hashes, offs, langs, weights };
  return cachedTable;
}

function encodeUTF8Prefix(src: string, out: Uint8Array, limit: number): number {
  let w = 0;
  const len = src.length;
  for (let i = 0; i < len && w < limit; i++) {
    let cp = src.charCodeAt(i);
    if (cp < 0x80) {
      out[w++] = cp;
    } else if (cp < 0x800) {
      out[w++] = 0xc0 | (cp >> 6);
      out[w++] = 0x80 | (cp & 0x3f);
    } else if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < len) {
      const lo = src.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        i++;
        cp = 0x10000 + ((cp - 0xd800) << 10) + (lo - 0xdc00);
        out[w++] = 0xf0 | (cp >> 18);
        out[w++] = 0x80 | ((cp >> 12) & 0x3f);
        out[w++] = 0x80 | ((cp >> 6) & 0x3f);
        out[w++] = 0x80 | (cp & 0x3f);
      } else {
        out[w++] = 0xef;
        out[w++] = 0xbf;
        out[w++] = 0xbd;
      }
    } else {
      out[w++] = 0xe0 | (cp >> 12);
      out[w++] = 0x80 | ((cp >> 6) & 0x3f);
      out[w++] = 0x80 | (cp & 0x3f);
    }
  }
  return w < limit ? w : limit;
}

function isASCIIWS(c: number): boolean {
  return c === 32 || c === 9 || c === 10 || c === 13;
}

function isAlpha(c: number): boolean {
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
}

function isDigit(c: number): boolean {
  return c >= 48 && c <= 57;
}

function isIdentStart(c: number): boolean {
  return isAlpha(c) || c === 95;
}

function isIdentCont(c: number): boolean {
  return isAlpha(c) || isDigit(c) || c === 95;
}

function isDelim(c: number): boolean {
  return (
    c === 40 ||
    c === 41 ||
    c === 91 ||
    c === 93 ||
    c === 123 ||
    c === 125 ||
    c === 59 ||
    c === 44
  );
}

function indexOfByte(
  b: Uint8Array,
  needle: number,
  from: number,
  to: number,
): number {
  for (let i = from; i < to; i++) {
    if (b[i] === needle) return i;
  }
  return -1;
}

function startsWithASCII(
  b: Uint8Array,
  from: number,
  to: number,
  prefix: string,
  fold: boolean,
): boolean {
  if (to - from < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    let a = b[from + i]!;
    let p = prefix.charCodeAt(i);
    if (fold) {
      if (a >= 65 && a <= 90) a += 32;
      if (p >= 65 && p <= 90) p += 32;
    }
    if (a !== p) return false;
  }
  return true;
}

function containsASCII(
  b: Uint8Array,
  from: number,
  to: number,
  needle: string,
): boolean {
  const nl = needle.length;
  if (nl === 0) return true;
  const limit = to - nl;
  const first = needle.charCodeAt(0);
  outer: for (let i = from; i <= limit; i++) {
    if (b[i] !== first) continue;
    for (let j = 1; j < nl; j++) {
      if (b[i + j] !== needle.charCodeAt(j)) continue outer;
    }
    return true;
  }
  return false;
}

function checkFastPrefix(b: Uint8Array, n: number): string {
  let ts = 0;
  while (ts < n && isASCIIWS(b[ts]!)) ts++;
  let te = n;
  while (te > ts && isASCIIWS(b[te - 1]!)) te--;
  if (ts >= te) return "plain";

  if (te - ts >= 2 && b[ts] === 35 && b[ts + 1] === 33) {
    const nl = indexOfByte(b, 10, ts, te);
    const le = nl >= 0 ? nl : te;
    for (let i = 0; i < DETECT_SHEBANGS.length; i++) {
      const r = DETECT_SHEBANGS[i]!;
      if (containsASCII(b, ts, le, r[0])) return r[1];
    }
  }
  for (let i = 0; i < DETECT_PREFIXES.length; i++) {
    const r = DETECT_PREFIXES[i]!;
    if (startsWithASCII(b, ts, te, r[0], r[2])) return r[1];
  }
  return "";
}

function isqrtInt(x: number): number {
  if (x <= 0) return 0;
  let r = Math.floor(Math.sqrt(x));
  while ((r + 1) * (r + 1) <= x) r++;
  while (r * r > x) r--;
  return r;
}

function detectImpl(src: string, reg: Registry | null): string {
  const b = utf8Buf;
  const n = encodeUTF8Prefix(src, b, DETECT_MAX_BYTES);

  const fast = checkFastPrefix(b, n);
  if (
    fast !== "" &&
    (reg === null || fast === "plain" || reg.lookup(fast) !== undefined)
  ) {
    return fast;
  }

  let ts = 0;
  while (ts < n && isASCIIWS(b[ts]!)) ts++;
  let te = n;
  while (te > ts && isASCIIWS(b[te - 1]!)) te--;
  if (ts >= te) return "plain";

  const { hashes, offs, langs, weights } = ensureTable();
  scoresBuf.fill(0);
  seenBuf.fill(0);
  let hits = 0;

  const addHash = (h: number): void => {
    let lo = 0;
    let hi = DETECT_FEAT_COUNT;
    let id = -1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const v = hashes[mid]!;
      if (v < h) lo = mid + 1;
      else if (v > h) hi = mid;
      else {
        id = mid;
        break;
      }
    }
    if (id < 0) return;
    const word = id >>> 5;
    const bit = 1 << (id & 31);
    if ((seenBuf[word]! & bit) !== 0) return;
    seenBuf[word] = seenBuf[word]! | bit;
    hits++;
    const end = offs[id + 1]!;
    for (let idx = offs[id]!; idx < end; idx++) {
      const lang = langs[idx]!;
      scoresBuf[lang] = scoresBuf[lang]! + weights[idx]!;
    }
  };

  const addKey = (k: string): void => {
    addHash(fnv32Str(FNV32_OFFSET, k));
  };

  const firstB = b[ts]!;
  const lastB = b[te - 1]!;
  if (firstB === 123 && lastB === 125) addKey("F:wrap_brace");
  else if (firstB === 91 && lastB === 93) addKey("F:wrap_bracket");
  else if (firstB === 60 && lastB === 62) addKey("F:wrap_angle");

  if (
    ts + 4 <= n &&
    b[ts] === 45 &&
    b[ts + 1] === 45 &&
    b[ts + 2] === 45 &&
    b[ts + 3] === 10 &&
    containsASCII(b, ts + 4, n, "\n---")
  ) {
    addKey("F:frontmatter");
  }

  let i = 0;
  let nonEmptyLines = 0;
  let semiEOLLines = 0;
  let colonEOLLines = 0;
  let braceEOLLines = 0;
  let tabIndentLines = 0;
  let keyColonLines = 0;
  let keyEqLines = 0;
  let dotKeyEqLines = 0;
  let digitBOLLines = 0;
  let col0PMLines = 0;
  let bracketLines = 0;
  let quotedColonHits = 0;
  let braceCount = 0;
  let braceDepth = 0;
  let maxBraceDepth = 0;
  let punctChars = 0;
  let alphaChars = 0;
  let nonASCIIBytes = 0;
  let nonWSChars = 0;
  let wordCount = 0;
  let lowerWordCount = 0;
  let upperWordCount = 0;
  let camelWordCount = 0;
  let snakeWordCount = 0;
  let prosePunctHits = 0;
  let tsHits = 0;
  let dottedQuadHits = 0;
  let upperTags = 0;
  let closeTags = 0;
  let atLineStart = true;

  while (i < n) {
    let c = b[i]!;

    if (atLineStart) {
      const lineStartPos = i;
      if (c === 9) tabIndentLines++;
      while (i < n && (b[i] === 32 || b[i] === 9)) {
        i++;
      }
      if (i >= n) break;
      if (b[i] === 10 || b[i] === 13) {
        i++;
        continue;
      }
      atLineStart = false;
      nonEmptyLines++;

      const nl = indexOfByte(b, 10, i, n);
      const le = nl >= 0 ? nl : n;
      let rle = le;
      while (rle > i && (b[rle - 1] === 32 || b[rle - 1] === 9 || b[rle - 1] === 13)) {
        rle--;
      }
      if (rle > i) {
        const endCh = b[rle - 1]!;
        if (endCh === 59) semiEOLLines++;
        else if (endCh === 58) colonEOLLines++;
        else if (endCh === 123 || endCh === 125) braceEOLLines++;
      }

      const c0 = b[i]!;
      if (isDigit(c0)) {
        digitBOLLines++;
      } else if (isIdentStart(c0)) {
        let j = i + 1;
        while (j < le && isIdentCont(b[j]!)) j++;
        if (j - i <= 24) {
          addHash(fnv32Bytes(H_LW, b, i, j));
          let k = j;
          let hasDot = false;
          while (k < le && (b[k] === 45 || b[k] === 46)) {
            if (b[k] === 46) hasDot = true;
            k++;
            while (k < le && isIdentCont(b[k]!)) k++;
          }
          let ks = k;
          while (ks < le && (b[ks] === 32 || b[ks] === 9)) ks++;
          if (
            ks < le &&
            b[ks] === 58 &&
            (ks + 1 === le || b[ks + 1] === 32 || b[ks + 1] === 9 || b[ks + 1] === 13)
          ) {
            keyColonLines++;
          } else if (ks < le && b[ks] === 61 && (ks + 1 === le || b[ks + 1] !== 61)) {
            keyEqLines++;
            if (hasDot) dotKeyEqLines++;
          }
          if (j - i <= 14) {
            let k2 = j;
            while (k2 < le && (b[k2] === 32 || b[k2] === 9)) k2++;
            if (k2 > j && k2 < le) {
              const c2 = b[k2]!;
              if (isIdentStart(c2)) {
                let k3 = k2 + 1;
                while (k3 < le && isIdentCont(b[k3]!)) k3++;
                if (k3 - k2 <= 14) {
                  addHash(fnv32Bytes(fnv32Byte(fnv32Bytes(H_LW2, b, i, j), 32), b, k2, k3));
                }
              } else if (c2 === 34) {
                addHash(fnv32Byte(fnv32Byte(fnv32Bytes(H_LW2, b, i, j), 32), 34));
              } else if (c2 === 123) {
                addHash(fnv32Byte(fnv32Byte(fnv32Bytes(H_LW2, b, i, j), 32), 123));
              }
            }
          }
        }
      } else if (c0 >= 33 && c0 < 128) {
        if (
          c0 === 91 &&
          rle - i >= 3 &&
          b[rle - 1] === 93 &&
          indexOfByte(b, 44, i + 1, rle - 1) < 0 &&
          indexOfByte(b, 34, i + 1, rle - 1) < 0 &&
          indexOfByte(b, 123, i + 1, rle - 1) < 0
        ) {
          bracketLines++;
        }
        let j = i;
        while (j < le && j - i < 3 && b[j]! >= 33 && b[j]! < 128 && !isIdentCont(b[j]!)) {
          j++;
        }
        if (j > i) {
          let h = fnv32Bytes(H_LP, b, i, j);
          if (j < rle && (b[j] === 32 || b[j] === 9)) {
            h = fnv32Byte(h, 32);
          }
          addHash(h);
          if (
            i === lineStartPos &&
            j - i === 1 &&
            (c0 === 43 ||
              (c0 === 45 &&
                (j >= rle || b[j]! !== 32 || (j + 1 < rle && b[j + 1]! === 32))))
          ) {
            col0PMLines++;
          }
        }
      }
      c = b[i]!;
    }

    if (c === 10) {
      atLineStart = true;
      i++;
      continue;
    }
    if (c === 32 || c === 9 || c === 13) {
      i++;
      continue;
    }

    nonWSChars++;

    if (c >= 128) {
      let j = i + 1;
      while (j < n && b[j]! >= 128) j++;
      const run = j - i;
      nonASCIIBytes += run;
      nonWSChars += run - 1;
      i = j;
      continue;
    }

    if (isIdentStart(c)) {
      let j = i + 1;
      let hasUpper = c >= 65 && c <= 90;
      let hasLower = c >= 97 && c <= 122;
      let hasUnder = c === 95;
      while (j < n && isIdentCont(b[j]!)) {
        const cj = b[j]!;
        if (cj >= 65 && cj <= 90) hasUpper = true;
        else if (cj >= 97 && cj <= 122) hasLower = true;
        else if (cj === 95) hasUnder = true;
        j++;
      }
      const wlen = j - i;
      alphaChars += wlen;
      nonWSChars += wlen - 1;
      wordCount++;
      if (hasLower && !hasUpper && !hasUnder) lowerWordCount++;
      if (hasUpper && hasLower) camelWordCount++;
      if (hasUpper && !hasLower && wlen >= 2) upperWordCount++;
      if (hasUnder && wlen >= 3) snakeWordCount++;

      if (wlen <= 24) {
        addHash(fnv32Bytes(H_W, b, i, j));
        if (i > 0) {
          if (b[i - 1] === 46 && (i < 2 || b[i - 2] !== 46)) {
            addHash(fnv32Bytes(H_WB_DOT, b, i, j));
          } else if (i >= 2 && b[i - 1] === 58 && b[i - 2] === 58) {
            addHash(fnv32Bytes(H_WB_DCOLON, b, i, j));
          } else {
            let p = i;
            while (
              p > 0 &&
              (b[p - 1] === 32 ||
                b[p - 1] === 9 ||
                b[p - 1] === 38 ||
                b[p - 1] === 42 ||
                b[p - 1] === 63)
            ) {
              p--;
            }
            if (p > 0) {
              if (b[p - 1] === 58 && (p < 2 || b[p - 2] !== 58)) {
                let q = p - 1;
                while (q > 0 && (b[q - 1] === 32 || b[q - 1] === 9)) q--;
                let ok = true;
                if (q > 0 && isDigit(b[q - 1]!)) {
                  while (q > 0 && isDigit(b[q - 1]!)) q--;
                  if (q === 0 || !isIdentStart(b[q - 1]!)) ok = false;
                }
                if (ok) addHash(fnv32Bytes(H_WB_COLON, b, i, j));
              } else if (p >= 2 && b[p - 1] === 62 && b[p - 2] === 45) {
                addHash(fnv32Bytes(H_WB_ARROW, b, i, j));
              }
            }
          }
        }
        if (j < n) {
          const nx = b[j]!;
          if (nx === 33) {
            addHash(fnv32Byte(fnv32Bytes(H_WA, b, i, j), 33));
          } else if (nx === 58) {
            if (j + 1 < n && b[j + 1] === 58) {
              addHash(fnv32Byte(fnv32Byte(fnv32Bytes(H_WA, b, i, j), 58), 58));
            } else {
              addHash(fnv32Byte(fnv32Bytes(H_WA, b, i, j), 58));
            }
          } else if (nx === 40) {
            addHash(fnv32Byte(fnv32Bytes(H_WA, b, i, j), 40));
          } else if (nx === 46 && j + 1 < n && isAlpha(b[j + 1]!)) {
            addHash(fnv32Byte(fnv32Bytes(H_WA, b, i, j), 46));
          } else if (nx === 61 && (j + 1 >= n || b[j + 1] !== 61)) {
            addHash(fnv32Byte(fnv32Bytes(H_WA, b, i, j), 61));
          } else if (nx === 60 && j + 1 < n && isAlpha(b[j + 1]!)) {
            addHash(fnv32Byte(fnv32Bytes(H_WA, b, i, j), 60));
          } else if ((nx === 34 || nx === 39) && wlen === 1) {
            addHash(fnv32Byte(fnv32Bytes(H_WA, b, i, j), 34));
          } else if (nx === 45 && j + 1 < n && b[j + 1] === 62) {
            addHash(fnv32Byte(fnv32Byte(fnv32Bytes(H_WA, b, i, j), 45), 62));
          } else if (nx === 45 && j + 1 < n && isAlpha(b[j + 1]!) && wlen <= 6) {
            addHash(fnv32Byte(fnv32Bytes(H_WA, b, i, j), 45));
          }
        }
      }
      i = j;
      continue;
    }

    if (isDigit(c)) {
      let j = i + 1;
      let dots = 0;
      while (j < n && (isDigit(b[j]!) || b[j] === 46 || b[j] === 95 || b[j] === 120 || b[j] === 88)) {
        if (b[j] === 46) dots++;
        j++;
      }
      if (dots === 3 && j - i <= 15) dottedQuadHits++;
      if (
        j - i === 4 &&
        i + 9 < n &&
        (b[i + 4] === 45 || b[i + 4] === 47 || b[i + 4] === 46) &&
        isDigit(b[i + 5]!) &&
        isDigit(b[i + 6]!) &&
        b[i + 7] === b[i + 4]
      ) {
        tsHits++;
      } else if (
        j - i === 2 &&
        i + 7 < n &&
        b[i + 2] === 58 &&
        isDigit(b[i + 3]!) &&
        isDigit(b[i + 4]!) &&
        b[i + 5] === 58
      ) {
        tsHits++;
      } else if (
        j - i === 6 &&
        i + 12 < n &&
        b[i + 6] === 32 &&
        isDigit(b[i + 7]!) &&
        isDigit(b[i + 8]!) &&
        isDigit(b[i + 12]!)
      ) {
        tsHits++;
      }
      nonWSChars += j - i - 1;
      i = j;
      continue;
    }

    if (c === 34 || c === 39) {
      const q = c;
      punctChars++;
      if (i + 2 < n && b[i + 1] === q && b[i + 2] === q) {
        addHash(fnv32Byte(fnv32Byte(fnv32Byte(H_S, q), q), q));
        i += 3;
        continue;
      }
      addHash(fnv32Byte(H_S, q));
      if (
        q === 39 &&
        i > 0 &&
        (b[i - 1] === 60 || b[i - 1] === 38) &&
        i + 1 < n &&
        isIdentStart(b[i + 1]!)
      ) {
        let k = i + 2;
        while (k < n && isIdentCont(b[k]!)) k++;
        if (k >= n || b[k] !== 39) {
          i++;
          continue;
        }
      }
      let j = i + 1;
      while (j < n && j - i < 80 && b[j] !== q && b[j] !== 10) {
        if (b[j] === 92 && j + 1 < n) {
          j += 2;
          continue;
        }
        j++;
      }
      if (j < n && b[j] === q) {
        let k = j + 1;
        while (k < n && (b[k] === 32 || b[k] === 9)) k++;
        if (k < n && b[k] === 58) quotedColonHits++;
        i = j + 1;
        continue;
      }
      i++;
      continue;
    }

    punctChars++;
    if (c === 123) {
      braceCount++;
      braceDepth++;
      if (braceDepth > maxBraceDepth) maxBraceDepth = braceDepth;
    } else if (c === 125) {
      braceCount++;
      if (braceDepth > 0) braceDepth--;
    }
    if ((c === 46 || c === 44) && i + 1 < n && b[i + 1] === 32) prosePunctHits++;

    if ((c === 64 || c === 36 || c === 35 || c === 92 || c === 58 || c === 37) && i + 1 < n) {
      const nx = b[i + 1]!;
      if (isAlpha(nx) || nx === 95) {
        let j = i + 2;
        while (j < n && (isIdentCont(b[j]!) || ((c === 64 || c === 35 || c === 36) && b[j] === 45))) {
          j++;
        }
        if (j - i <= 24) {
          addHash(fnv32Bytes(H_P, b, i, j));
          addHash(fnv32Byte(H_S, c));
          i = j;
          continue;
        }
      }
    }

    if (c === 60 && i + 1 < n) {
      const nx = b[i + 1]!;
      if (nx === 47 && i + 2 < n && isAlpha(b[i + 2]!)) {
        closeTags++;
        addHash(fnv32Byte(fnv32Byte(H_S, 60), 47));
        i += 2;
        continue;
      } else if (isAlpha(nx)) {
        let j = i + 1;
        while (j < n && (isIdentCont(b[j]!) || b[j] === 45 || b[j] === 58)) j++;
        if (
          j < n &&
          (b[j] === 32 || b[j] === 9 || b[j] === 10 || b[j] === 13 || b[j] === 62 || b[j] === 47)
        ) {
          if (nx >= 65 && nx <= 90) upperTags++;
          if (j - (i + 1) <= 20) {
            addHash(fnv32Bytes(H_T, b, i + 1, j));
            const col = indexOfByte(b, 58, i + 1, j);
            if (col > i + 1) addHash(fnv32Bytes(H_T, b, i + 1, col + 1));
          }
        }
      }
    }

    let j = i + 1;
    while (
      j < n &&
      j - i < 3 &&
      b[j]! >= 33 &&
      b[j]! < 128 &&
      !isIdentCont(b[j]!) &&
      b[j] !== 34 &&
      b[j] !== 39
    ) {
      const ch = b[j]!;
      if (
        (ch === 64 || ch === 36 || ch === 35 || ch === 92 || ch === 37) &&
        ch !== c &&
        j + 1 < n &&
        (isAlpha(b[j + 1]!) || b[j + 1] === 95)
      ) {
        break;
      }
      j++;
    }
    if (c >= 33 && c < 128) {
      const symLen = j - i;
      if (!(symLen === 2 && b[i] === 42 && b[i + 1] === 47)) {
        addHash(fnv32Bytes(H_S, b, i, j));
      }
      if (symLen === 3 && (b[i] !== b[i + 1] || b[i + 1] !== b[i + 2])) {
        addHash(fnv32Bytes(H_S, b, i, i + 2));
      }
      if (symLen >= 2 && b[i] !== b[i + 1] && isDelim(b[i]!)) {
        addHash(fnv32Byte(H_S, b[i]!));
      }
    }
    nonWSChars += j - i - 1;
    i = j;
  }

  if (nonEmptyLines <= 1) addKey("F:single_line");
  else if (nonEmptyLines <= 4) addKey("F:few_lines");
  if (nonEmptyLines > 0) {
    if (semiEOLLines >= 2 || semiEOLLines / nonEmptyLines >= 0.35) addKey("F:semi_eol");
    if (colonEOLLines >= 2 || colonEOLLines / nonEmptyLines >= 0.25) addKey("F:colon_eol");
    if (braceEOLLines >= 2) addKey("F:brace_eol");
    if (tabIndentLines >= 2) addKey("F:tab_indent");
    if (col0PMLines >= 1) addKey("F:col0_pm");
    if (col0PMLines >= 3) addKey("F:col0_pm_many");
    if (keyColonLines >= 2 || (nonEmptyLines <= 5 && keyColonLines >= 1)) addKey("F:key_colon");
    if (keyEqLines >= 2 || (nonEmptyLines <= 5 && keyEqLines >= 1)) addKey("F:key_eq");
    if (dotKeyEqLines >= 2 || (nonEmptyLines <= 5 && dotKeyEqLines >= 1)) addKey("F:dot_key_eq");
    if (digitBOLLines >= 2) addKey("F:digit_bol");
    if (digitBOLLines >= 2 && digitBOLLines / nonEmptyLines >= 0.5) addKey("F:digit_bol_most");
  }

  if (bracketLines >= 1) addKey("F:bracket_line");
  if (quotedColonHits >= 1) addKey("F:quoted_colon");
  if (quotedColonHits >= 3) addKey("F:quoted_colon_many");
  if (braceCount === 0) addKey("F:no_braces");
  else if (braceCount >= 4) addKey("F:many_braces");
  if (maxBraceDepth >= 2) addKey("F:brace_depth_2");
  if (maxBraceDepth >= 3) addKey("F:brace_depth_3");
  if (tsHits >= 1) addKey("F:timestamp");
  if (tsHits >= 3) addKey("F:timestamp_many");
  if (dottedQuadHits >= 1) addKey("F:dotted_quad");
  if (upperTags >= 1) addKey("F:upper_tag");
  if (closeTags >= 1) addKey("F:close_tag");

  if (nonWSChars > 0) {
    const punctRatio = punctChars / nonWSChars;
    const textRatio = (alphaChars + nonASCIIBytes) / nonWSChars;
    if (punctRatio < 0.06) addKey("F:punct_very_low");
    else if (punctRatio < 0.14) addKey("F:punct_low");
    else if (punctRatio > 0.30) addKey("F:punct_high");
    if (textRatio > 0.78 && punctRatio < 0.08 && (prosePunctHits >= 2 || nonASCIIBytes >= 12)) {
      addKey("F:prose_like");
    }
    if (
      wordCount >= 4 &&
      lowerWordCount / wordCount >= 0.65 &&
      punctRatio < 0.08 &&
      braceCount === 0
    ) {
      addKey("F:prose_sentence");
    }
  }
  if (wordCount >= 5) {
    if (camelWordCount / wordCount >= 0.20) addKey("F:camel_case");
    if (snakeWordCount / wordCount >= 0.20) addKey("F:snake_case");
    if (upperWordCount / wordCount >= 0.25) addKey("F:upper_words");
  }

  const mul = hits > 0 ? isqrtInt(hits * 256) : 16;
  let bestIdx = -1;
  let bestVal = 0;
  for (let c = 0; c < DETECT_LANG_COUNT; c++) {
    const name = DETECT_LANG_NAMES[c]!;
    if (reg !== null && name !== "plain" && reg.lookup(name) === undefined) {
      continue;
    }
    const val = scoresBuf[c]! * 256 + DETECT_LANG_BIAS[c]! * mul;
    if (bestIdx < 0 || val > bestVal) {
      bestIdx = c;
      bestVal = val;
    }
  }
  return bestIdx >= 0 ? DETECT_LANG_NAMES[bestIdx]! : "plain";
}

/**
 * Guesses the canonical language name for src using O(1) prefix inspection
 * and a sparse int8 linear model. Returns "plain" for prose.
 */
export function detect(src: string): string {
  return detectImpl(src, null);
}

/**
 * Guesses the canonical language name for src restricted to grammars
 * registered in reg (plus "plain").
 */
export function detectIn(src: string, reg: Registry): string {
  return detectImpl(src, reg);
}
