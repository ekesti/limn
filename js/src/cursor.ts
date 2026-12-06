/** Reports whether code unit c is an ASCII decimal digit. */
export function isDigit(c: number): boolean {
  return c >= 48 && c <= 57;
}

function isHexDigit(c: number): boolean {
  return (c >= 48 && c <= 57) || (c >= 97 && c <= 102) || (c >= 65 && c <= 70);
}

export function scanNestedComment(
  src: string,
  pos: number,
  open: string,
  close: string,
): number {
  const n = src.length;
  let depth = 1;
  while (pos < n && depth > 0) {
    const closeIdx = src.indexOf(close, pos);
    if (closeIdx < 0) {
      return n;
    }
    const openIdx = src.indexOf(open, pos);
    if (openIdx >= 0 && openIdx < closeIdx) {
      depth++;
      pos = openIdx + open.length;
      continue;
    }
    depth--;
    pos = closeIdx + close.length;
  }
  return pos;
}

/** Scans a numeric literal (decimal, 0x/0b/0o, leading-dot float, exponent). */
export function scanNumber(src: string, pos: number): number {
  const n = src.length;
  let i = pos;
  if (i + 1 < n && src.charCodeAt(i) === 48) {
    const next = src.charCodeAt(i + 1);
    if (next === 120 || next === 88) {
      i += 2;
      while (
        i < n &&
        (isHexDigit(src.charCodeAt(i)) || src.charCodeAt(i) === 95)
      ) {
        i++;
      }
      return i;
    }
    if (next === 98 || next === 66) {
      i += 2;
      while (i < n) {
        const ch = src.charCodeAt(i);
        if (ch === 48 || ch === 49 || ch === 95) {
          i++;
        } else {
          break;
        }
      }
      return i;
    }
    if (next === 111 || next === 79) {
      i += 2;
      while (i < n) {
        const ch = src.charCodeAt(i);
        if ((ch >= 48 && ch <= 55) || ch === 95) {
          i++;
        } else {
          break;
        }
      }
      return i;
    }
  }

  if (i < n && src.charCodeAt(i) === 46) {
    i++;
    while (i < n && (isDigit(src.charCodeAt(i)) || src.charCodeAt(i) === 95)) {
      i++;
    }
  } else {
    while (i < n && (isDigit(src.charCodeAt(i)) || src.charCodeAt(i) === 95)) {
      i++;
    }
    if (i + 1 < n && src.charCodeAt(i) === 46) {
      const next = src.charCodeAt(i + 1);
      if (isDigit(next)) {
        i++;
        while (
          i < n &&
          (isDigit(src.charCodeAt(i)) || src.charCodeAt(i) === 95)
        ) {
          i++;
        }
      } else if (next === 101 || next === 69) {
        let j = i + 2;
        if (j < n && (src.charCodeAt(j) === 43 || src.charCodeAt(j) === 45)) {
          j++;
        }
        if (j < n && isDigit(src.charCodeAt(j))) {
          i++;
        }
      }
    }
  }

  if (i < n && (src.charCodeAt(i) === 101 || src.charCodeAt(i) === 69)) {
    let j = i + 1;
    if (j < n && (src.charCodeAt(j) === 43 || src.charCodeAt(j) === 45)) {
      j++;
    }
    if (j < n && isDigit(src.charCodeAt(j))) {
      i = j;
      while (
        i < n &&
        (isDigit(src.charCodeAt(i)) || src.charCodeAt(i) === 95)
      ) {
        i++;
      }
    }
  }

  return i;
}

export const ESC_HEX2 = 1 << 0;
export const ESC_U4 = 1 << 1;
export const ESC_U8 = 1 << 2;
export const ESC_U_BRACE = 1 << 3;
export const ESC_OCT3 = 1 << 4;

/** Scans a backslash escape sequence starting at '\\' in src at pos. */
export function scanEscape(src: string, pos: number, flags = 0): number {
  const n = src.length;
  if (pos + 1 >= n) {
    return n;
  }
  const ch = src.charCodeAt(pos + 1);
  if (flags !== 0) {
    if (ch === 120 && (flags & ESC_HEX2) !== 0) {
      let end = pos + 2;
      while (end < n && end < pos + 4 && isHexDigit(src.charCodeAt(end))) {
        end++;
      }
      return end;
    }
    if (ch === 117) {
      const end0 = pos + 2;
      if ((flags & ESC_U_BRACE) !== 0 && end0 < n && src.charCodeAt(end0) === 123) {
        let j = end0 + 1;
        let hasHex = false;
        while (j < n) {
          const c = src.charCodeAt(j);
          if (isHexDigit(c)) {
            hasHex = true;
            j++;
          } else if (c === 95 || c === 32) {
            j++;
          } else {
            break;
          }
        }
        return hasHex && j < n && src.charCodeAt(j) === 125 ? j + 1 : end0;
      }
      if ((flags & ESC_U4) !== 0) {
        let end = end0;
        while (end < n && end < pos + 6 && isHexDigit(src.charCodeAt(end))) {
          end++;
        }
        return end;
      }
    }
    if (ch === 85 && (flags & ESC_U8) !== 0) {
      let end = pos + 2;
      while (end < n && end < pos + 10 && isHexDigit(src.charCodeAt(end))) {
        end++;
      }
      return end;
    }
    if (ch >= 48 && ch <= 55 && (flags & ESC_OCT3) !== 0) {
      let end = pos + 2;
      while (
        end < n &&
        end < pos + 4 &&
        src.charCodeAt(end) >= 48 &&
        src.charCodeAt(end) <= 55
      ) {
        end++;
      }
      return end;
    }
  }
  if (ch === 13 && pos + 2 < n && src.charCodeAt(pos + 2) === 10) {
    return pos + 3;
  }
  if (ch >= 0xd800 && ch <= 0xdbff && pos + 2 < n) {
    const lo = src.charCodeAt(pos + 2);
    if (lo >= 0xdc00 && lo <= 0xdfff) {
      return pos + 3;
    }
  }
  return pos + 2;
}

/** Finds the first index >= pos where src.charCodeAt(i) is a or b, or src.length if absent. */
export function findByte2(src: string, pos: number, a: number, b: number): number {
  const n = src.length;
  while (pos < n) {
    const c = src.charCodeAt(pos);
    if (c === a || c === b) return pos;
    pos++;
  }
  return n;
}

/** Finds the first index >= pos where src.charCodeAt(i) is a, b, or c3, or src.length if absent. */
export function findByte3(src: string, pos: number, a: number, b: number, c3: number): number {
  const n = src.length;
  while (pos < n) {
    const c = src.charCodeAt(pos);
    if (c === a || c === b || c === c3) return pos;
    pos++;
  }
  return n;
}
