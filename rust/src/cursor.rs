const SWAR_LO: u64 = 0x0101_0101_0101_0101;
const SWAR_HI: u64 = 0x8080_8080_8080_8080;

#[inline(always)]
const fn has_zero_byte(x: u64) -> u64 {
    x.wrapping_sub(SWAR_LO) & !x & SWAR_HI
}

#[inline(always)]
const fn first_match_byte(mask: u64) -> usize {
    #[cfg(target_endian = "little")]
    {
        (mask.trailing_zeros() >> 3) as usize
    }
    #[cfg(target_endian = "big")]
    {
        (mask.leading_zeros() >> 3) as usize
    }
}

/// Searches `haystack` for the first occurrence of byte `needle`.
#[inline]
#[must_use]
pub(crate) fn find_byte(haystack: &[u8], needle: u8) -> Option<usize> {
    let splat = u64::from(needle) * SWAR_LO;
    let (chunks, rem) = haystack.as_chunks::<8>();
    let mut offset = 0usize;
    for chunk in chunks {
        let word = u64::from_ne_bytes(*chunk);
        let mask = has_zero_byte(word ^ splat);
        if mask != 0 {
            return Some(offset + first_match_byte(mask));
        }
        offset += 8;
    }
    for (idx, &b) in rem.iter().enumerate() {
        if b == needle {
            return Some(offset + idx);
        }
    }
    None
}

/// Searches `haystack` for the first occurrence of byte `a` or `b`.
#[cfg(feature = "__lang")]
#[inline]
#[must_use]
pub(crate) fn find_byte2(haystack: &[u8], a: u8, b: u8) -> Option<usize> {
    let sa = u64::from(a) * SWAR_LO;
    let sb = u64::from(b) * SWAR_LO;
    let (chunks, rem) = haystack.as_chunks::<8>();
    let mut offset = 0usize;
    for chunk in chunks {
        let word = u64::from_ne_bytes(*chunk);
        let mask = has_zero_byte(word ^ sa) | has_zero_byte(word ^ sb);
        if mask != 0 {
            return Some(offset + first_match_byte(mask));
        }
        offset += 8;
    }
    for (idx, &ch) in rem.iter().enumerate() {
        if ch == a || ch == b {
            return Some(offset + idx);
        }
    }
    None
}

/// Searches `haystack` for the first occurrence of byte `a`, `b`, or `c`.
#[cfg(feature = "__lang")]
#[inline]
#[must_use]
pub(crate) fn find_byte3(haystack: &[u8], a: u8, b: u8, c: u8) -> Option<usize> {
    let sa = u64::from(a) * SWAR_LO;
    let sb = u64::from(b) * SWAR_LO;
    let sc = u64::from(c) * SWAR_LO;
    let (chunks, rem) = haystack.as_chunks::<8>();
    let mut offset = 0usize;
    for chunk in chunks {
        let word = u64::from_ne_bytes(*chunk);
        let mask = has_zero_byte(word ^ sa) | has_zero_byte(word ^ sb) | has_zero_byte(word ^ sc);
        if mask != 0 {
            return Some(offset + first_match_byte(mask));
        }
        offset += 8;
    }
    for (idx, &ch) in rem.iter().enumerate() {
        if ch == a || ch == b || ch == c {
            return Some(offset + idx);
        }
    }
    None
}

/// Searches `haystack` for the first occurrence of subslice `needle`.
#[cfg(any(feature = "detect", feature = "__lang"))]
#[inline]
#[must_use]
pub(crate) fn find_bytes(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() {
        return Some(0);
    }
    if needle.len() == 1 {
        return find_byte(haystack, needle[0]);
    }
    if haystack.len() < needle.len() {
        return None;
    }
    let first = needle[0];
    let mut i = 0;
    let limit = haystack.len() - needle.len() + 1;
    while i < limit {
        let rel = find_byte(&haystack[i..limit], first)?;
        let pos = i + rel;
        if &haystack[pos..pos + needle.len()] == needle {
            return Some(pos);
        }
        i = pos + 1;
    }
    None
}

#[cfg(feature = "__lang")]
mod vm_scan {
    use super::find_bytes;

    /// Scans a nested block comment starting at `pos` after the opening `open`
    /// delimiter.
    pub(crate) fn scan_nested_comment(
        bytes: &[u8],
        mut pos: usize,
        open: &[u8],
        close: &[u8],
    ) -> usize {
        let mut depth = 1usize;
        while pos < bytes.len() && depth > 0 {
            let Some(close_idx) = find_bytes(&bytes[pos..], close) else {
                return bytes.len();
            };
            if let Some(open_idx) = find_bytes(&bytes[pos..pos + close_idx], open) {
                depth += 1;
                pos += open_idx + open.len();
                continue;
            }
            depth -= 1;
            pos += close_idx + close.len();
        }
        pos
    }

    /// Returns `true` if `c` is an ASCII decimal digit.
    #[inline]
    #[must_use]
    pub(crate) const fn is_digit(c: u8) -> bool {
        c.is_ascii_digit()
    }

    #[inline]
    const fn is_hex_digit(c: u8) -> bool {
        c.is_ascii_hexdigit()
    }

    /// Scans a numeric literal (decimal, `0x`/`0b`/`0o`, leading-dot float,
    /// exponent) starting at `pos`, stopping before a `".."` range operator.
    #[must_use]
    pub(crate) fn scan_number(src: &str, pos: usize) -> usize {
        let bytes = src.as_bytes();
        let n = bytes.len();
        let mut i = pos;
        if i + 1 < n && bytes[i] == b'0' {
            match bytes[i + 1] {
                b'x' | b'X' => {
                    i += 2;
                    while i < n && (is_hex_digit(bytes[i]) || bytes[i] == b'_') {
                        i += 1;
                    }
                    return i;
                }
                b'b' | b'B' => {
                    i += 2;
                    while i < n && matches!(bytes[i], b'0' | b'1' | b'_') {
                        i += 1;
                    }
                    return i;
                }
                b'o' | b'O' => {
                    i += 2;
                    while i < n && ((b'0'..=b'7').contains(&bytes[i]) || bytes[i] == b'_') {
                        i += 1;
                    }
                    return i;
                }
                _ => {}
            }
        }

        if i < n && bytes[i] == b'.' {
            i += 1;
            while i < n && (is_digit(bytes[i]) || bytes[i] == b'_') {
                i += 1;
            }
        } else {
            while i < n && (is_digit(bytes[i]) || bytes[i] == b'_') {
                i += 1;
            }
            if i + 1 < n && bytes[i] == b'.' {
                if is_digit(bytes[i + 1]) {
                    i += 1;
                    while i < n && (is_digit(bytes[i]) || bytes[i] == b'_') {
                        i += 1;
                    }
                } else if matches!(bytes[i + 1], b'e' | b'E') {
                    let mut j = i + 2;
                    if j < n && matches!(bytes[j], b'+' | b'-') {
                        j += 1;
                    }
                    if j < n && is_digit(bytes[j]) {
                        i += 1;
                    }
                }
            }
        }

        if i < n && matches!(bytes[i], b'e' | b'E') {
            let mut j = i + 1;
            if j < n && matches!(bytes[j], b'+' | b'-') {
                j += 1;
            }
            if j < n && is_digit(bytes[j]) {
                i = j;
                while i < n && (is_digit(bytes[i]) || bytes[i] == b'_') {
                    i += 1;
                }
            }
        }

        i
    }

    pub(crate) const ESC_HEX2: u8 = 1 << 0;
    pub(crate) const ESC_U4: u8 = 1 << 1;
    pub(crate) const ESC_U8: u8 = 1 << 2;
    pub(crate) const ESC_U_BRACE: u8 = 1 << 3;
    pub(crate) const ESC_OCT3: u8 = 1 << 4;

    /// Scans a backslash escape sequence starting at `'\\'` in `src[pos..]`.
    #[must_use]
    pub(crate) fn scan_escape(src: &str, pos: usize, flags: u8) -> usize {
        let bytes = src.as_bytes();
        let n = bytes.len();
        if pos + 1 >= n {
            return n;
        }
        let b = bytes[pos + 1];
        if flags != 0 {
            match b {
                b'x' if flags & ESC_HEX2 != 0 => {
                    let mut end = pos + 2;
                    while end < n && end < pos + 4 && is_hex_digit(bytes[end]) {
                        end += 1;
                    }
                    return end;
                }
                b'u' => {
                    let end0 = pos + 2;
                    if flags & ESC_U_BRACE != 0 && end0 < n && bytes[end0] == b'{' {
                        let mut j = end0 + 1;
                        let mut has_hex = false;
                        while j < n {
                            let c = bytes[j];
                            if is_hex_digit(c) {
                                has_hex = true;
                                j += 1;
                            } else if matches!(c, b'_' | b' ') {
                                j += 1;
                            } else {
                                break;
                            }
                        }
                        return if has_hex && j < n && bytes[j] == b'}' {
                            j + 1
                        } else {
                            end0
                        };
                    }
                    if flags & ESC_U4 != 0 {
                        let mut end = end0;
                        while end < n && end < pos + 6 && is_hex_digit(bytes[end]) {
                            end += 1;
                        }
                        return end;
                    }
                }
                b'U' if flags & ESC_U8 != 0 => {
                    let mut end = pos + 2;
                    while end < n && end < pos + 10 && is_hex_digit(bytes[end]) {
                        end += 1;
                    }
                    return end;
                }
                b'0'..=b'7' if flags & ESC_OCT3 != 0 => {
                    let mut end = pos + 2;
                    while end < n && end < pos + 4 && (b'0'..=b'7').contains(&bytes[end]) {
                        end += 1;
                    }
                    return end;
                }
                _ => {}
            }
        }
        if b == b'\r' && pos + 2 < n && bytes[pos + 2] == b'\n' {
            return pos + 3;
        }
        if b >= 0x80 {
            pos + 1
                + src[pos + 1..]
                    .chars()
                    .next()
                    .map(char::len_utf8)
                    .unwrap_or(1)
        } else {
            pos + 2
        }
    }
}

#[cfg(feature = "__lang")]
pub(crate) use vm_scan::*;
