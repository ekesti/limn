import {
  DETECT_BOOSTS,
  DETECT_LANG_COUNT,
  DETECT_LANG_NAMES,
  DETECT_LINE_PREFIX_IDX,
  DETECT_LINE_PREFIXES,
  DETECT_LINE_RULES,
  DETECT_MAX_BYTES,
  DETECT_MIN_SCORE,
  DETECT_PREFIXES,
  DETECT_SHEBANGS,
  DETECT_SYMBOL_IDX,
  DETECT_SYMBOLS,
  DETECT_WORD_IDX,
  DETECT_WORDS,
  DETECT_WRAPS,
  type DetectHits,
  LINE_CONTAINS,
  LINE_KEY_SEP,
  LINE_WRAP,
  LP_AT_COL0,
  LP_NOT_REPEAT,
  LR_SPACE_OR_EOL,
  LR_TRIM_KEY,
} from "./generated/detect.js";

function isIdentStart(c: number): boolean {
  return (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95 || c >= 0x80;
}

function isIdentCont(c: number): boolean {
  return (
    (c >= 97 && c <= 122) ||
    (c >= 65 && c <= 90) ||
    (c >= 48 && c <= 57) ||
    c === 95 ||
    c >= 0x80
  );
}

function hasPrefixFold(s: string, prefix: string): boolean {
  if (s.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    let a = s.charCodeAt(i);
    let b = prefix.charCodeAt(i);
    if (a >= 65 && a <= 90) a += 32;
    if (b >= 65 && b <= 90) b += 32;
    if (a !== b) return false;
  }
  return true;
}

function containsAnyChar(s: string, chars: string): boolean {
  for (let i = 0; i < chars.length; i++) {
    if (s.indexOf(chars[i]!) >= 0) return true;
  }
  return false;
}

function isSimpleKeySpan(s: string, start: number, end: number): boolean {
  if (start >= end) return false;
  for (let i = start; i < end; i++) {
    const ch = s.charCodeAt(i);
    if (isIdentCont(ch) || ch === 45 || ch === 46) continue;
    return false;
  }
  return true;
}

function addHits(scores: Int32Array, hits: DetectHits): void {
  for (let k = 0; k < hits.length; k++) {
    const h = hits[k]!;
    scores[h[0]] = scores[h[0]]! + h[1];
  }
}

function evalLine(scores: Int32Array, line: string): void {
  for (let k = 0; k < DETECT_LINE_RULES.length; k++) {
    const r = DETECT_LINE_RULES[k]!;
    const kind = r[0];
    if (kind === LINE_WRAP) {
      if (line.length > 2 && line.charCodeAt(0) === r[2].charCodeAt(0)) {
        const tl = line.trim();
        if (
          tl.length > 2 &&
          tl.charCodeAt(tl.length - 1) === r[3].charCodeAt(0) &&
          (r[4] === "" || !containsAnyChar(tl, r[4]))
        ) {
          addHits(scores, r[5]);
        }
      }
    } else if (kind === LINE_KEY_SEP) {
      const pos = line.indexOf(r[2]);
      if (pos > 0) {
        let ks = 0;
        let ke = pos;
        if ((r[1] & LR_TRIM_KEY) !== 0) {
          while (ks < ke && line.charCodeAt(ks) <= 32) ks++;
          while (ke > ks && line.charCodeAt(ke - 1) <= 32) ke--;
        }
        if (
          isSimpleKeySpan(line, ks, ke) &&
          ((r[1] & LR_SPACE_OR_EOL) === 0 ||
            pos + 1 === line.length ||
            line.charCodeAt(pos + 1) === 32)
        ) {
          if (r[3] !== "" && containsAnyChar(line, r[3])) {
            addHits(scores, r[6]);
          } else {
            addHits(scores, r[5]);
          }
        }
      }
    } else if (kind === LINE_CONTAINS) {
      if (
        line.includes(r[2]) &&
        (r[3] === "" || line.includes(r[3])) &&
        (r[4] === "" || !line.includes(r[4]))
      ) {
        addHits(scores, r[5]);
      }
    }
  }
}

/**
 * Guesses the canonical language name for src using O(1) prefix inspection
 * and a single-pass table-driven scorer. Returns "plain" if confidence is low.
 */
export function detect(src: string): string {
  if (src.length > DETECT_MAX_BYTES) {
    src = src.slice(0, DETECT_MAX_BYTES);
  }
  const trimmed = src.trim();
  if (trimmed === "") return "plain";

  if (trimmed.startsWith("#!")) {
    const nl = trimmed.indexOf("\n", 2);
    const shebang = nl >= 0 ? trimmed.slice(2, nl) : trimmed.slice(2);
    for (let k = 0; k < DETECT_SHEBANGS.length; k++) {
      const r = DETECT_SHEBANGS[k]!;
      if (shebang.includes(r[0])) return r[1];
    }
  }
  for (let k = 0; k < DETECT_PREFIXES.length; k++) {
    const r = DETECT_PREFIXES[k]!;
    if (!(r[2] ? hasPrefixFold(trimmed, r[0]) : trimmed.startsWith(r[0]))) {
      continue;
    }
    if (r[3] !== "" && trimmed.indexOf(r[3], r[0].length) < 0) continue;
    const anyOf = r[4];
    if (anyOf.length > 0) {
      let ok = false;
      for (let j = 0; j < anyOf.length; j++) {
        if (trimmed.includes(anyOf[j]!)) {
          ok = true;
          break;
        }
      }
      if (!ok) continue;
    }
    return r[1];
  }

  const scores = new Int32Array(DETECT_LANG_COUNT);
  const first = trimmed.charCodeAt(0);
  const last = trimmed.charCodeAt(trimmed.length - 1);
  for (let k = 0; k < DETECT_WRAPS.length; k++) {
    const r = DETECT_WRAPS[k]!;
    if (first === r[0] && last === r[1]) {
      addHits(scores, r[2]);
      break;
    }
  }

  const n = src.length;
  let i = 0;
  let atLineStart = true;
  let flags = 0;

  while (i < n) {
    if (atLineStart) {
      const lineStartPos = i;
      while (i < n && (src.charCodeAt(i) === 32 || src.charCodeAt(i) === 9)) {
        i++;
      }
      if (i >= n) break;
      atLineStart = false;
      const nl = src.indexOf("\n", i);
      const lineEnd = nl >= 0 ? nl : n;
      const line = src.slice(i, lineEnd);
      const c0 = src.charCodeAt(i);
      if (c0 < 128) {
        const lo = DETECT_LINE_PREFIX_IDX[c0]!;
        const hi = DETECT_LINE_PREFIX_IDX[c0 + 1]!;
        for (let k = lo; k < hi; k++) {
          const r = DETECT_LINE_PREFIXES[k]!;
          if ((r[1] & LP_AT_COL0) !== 0 && i !== lineStartPos) continue;
          if (!src.startsWith(r[0], i)) continue;
          if (
            (r[1] & LP_NOT_REPEAT) !== 0 &&
            (i + r[0].length >= n || src.charCodeAt(i + r[0].length) === c0)
          ) {
            continue;
          }
          addHits(scores, r[2]);
          break;
        }
      }
      evalLine(scores, line);
    }

    const ch = src.charCodeAt(i);
    if (ch === 10) {
      atLineStart = true;
      i++;
      continue;
    }

    if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (i < n && isIdentCont(src.charCodeAt(i))) i++;
      if (ch < 128) {
        const wLen = i - start;
        const lo = DETECT_WORD_IDX[ch]!;
        const hi = DETECT_WORD_IDX[ch + 1]!;
        for (let k = lo; k < hi; k++) {
          const r = DETECT_WORDS[k]!;
          if (r[0].length === wLen && src.startsWith(r[0], start)) {
            if (r[1] !== "" && !src.startsWith(r[1], i)) continue;
            if (r[2] !== "" && (start < r[2].length || !src.startsWith(r[2], start - r[2].length))) {
              continue;
            }
            addHits(scores, r[3]);
            break;
          }
        }
      }
      continue;
    }

    let step = 1;
    if (ch < 128) {
      const lo = DETECT_SYMBOL_IDX[ch]!;
      const hi = DETECT_SYMBOL_IDX[ch + 1]!;
      for (let k = lo; k < hi; k++) {
        const r = DETECT_SYMBOLS[k]!;
        if (src.startsWith(r[0], i)) {
          flags |= r[2];
          addHits(scores, r[3]);
          step = r[1];
          break;
        }
      }
    }
    i += step;
  }

  if (flags !== 0) {
    for (let k = 0; k < DETECT_BOOSTS.length; k++) {
      const r = DETECT_BOOSTS[k]!;
      if ((flags & r[0]) === 0) continue;
      const s = scores[r[1]]!;
      const rv = scores[r[2]]!;
      if (s > 0 && (s > rv || (r[5] && s === rv))) {
        scores[r[3]] = scores[r[3]]! + s + r[4];
      }
    }
  }

  let bestIdx = -1;
  let bestScore = DETECT_MIN_SCORE;
  for (let idx = 0; idx < DETECT_LANG_COUNT; idx++) {
    const s = scores[idx]!;
    if (s > bestScore) {
      bestScore = s;
      bestIdx = idx;
    }
  }
  return bestIdx < 0 ? "plain" : DETECT_LANG_NAMES[bestIdx]!;
}
