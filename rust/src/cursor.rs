/// Searches `haystack` for the first occurrence of byte `needle`.
#[inline]
#[must_use]
pub(crate) fn find_byte(haystack: &[u8], needle: u8) -> Option<usize> {
    const LO: u64 = 0x0101_0101_0101_0101;
    const HI: u64 = 0x8080_8080_8080_8080;
    let splat = u64::from(needle) * LO;
    let (chunks, rem) = haystack.as_chunks::<8>();
    let mut offset = 0usize;
    for chunk in chunks {
        let word = u64::from_ne_bytes(*chunk);
        let x = word ^ splat;
        let mask = x.wrapping_sub(LO) & !x & HI;
        if mask != 0 {
            #[cfg(target_endian = "little")]
            let byte_idx = (mask.trailing_zeros() >> 3) as usize;
            #[cfg(target_endian = "big")]
            let byte_idx = (mask.leading_zeros() >> 3) as usize;
            return Some(offset + byte_idx);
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

/// Searches `haystack` for the first occurrence of subslice `needle`.
#[cfg(any(
    feature = "detect",
    feature = "lang-clike",
    feature = "lang-data",
    feature = "lang-js",
    feature = "lang-markup",
    feature = "lang-scripting",
    feature = "lang-shell",
))]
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

#[cfg(any(
    feature = "lang-clike",
    feature = "lang-data",
    feature = "lang-js",
    feature = "lang-markup",
    feature = "lang-scripting",
    feature = "lang-shell",
))]
mod vm_scan {
    use super::find_bytes;
    use crate::{Emitter, TokenKind};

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

    /// Emits a comment span `[start, end)` while highlighting standalone
    /// `TODO`, `FIXME`, `BUG`, `XXX`, and `HACK` markers as
    /// [`TokenKind::Error`].
    pub(crate) fn emit_comment_with_todo(src: &str, start: usize, end: usize, e: &mut Emitter<'_>) {
        if start >= end {
            return;
        }
        let bytes = src.as_bytes();
        let mut cur = start;
        let mut i = start;
        while i < end {
            let ch = bytes[i];
            if !(b'B'..=b'X').contains(&ch) || (i > start && is_ident_cont(bytes[i - 1])) {
                i += 1;
                continue;
            }
            let kw_len = match ch {
                b'T' if i + 4 <= end && &bytes[i..i + 4] == b"TODO" => 4,
                b'F' if i + 5 <= end && &bytes[i..i + 5] == b"FIXME" => 5,
                b'B' if i + 3 <= end && &bytes[i..i + 3] == b"BUG" => 3,
                b'X' if i + 3 <= end && &bytes[i..i + 3] == b"XXX" => 3,
                b'H' if i + 4 <= end && &bytes[i..i + 4] == b"HACK" => 4,
                _ => 0,
            };
            if kw_len == 0 {
                i += 1;
                continue;
            }
            let after = i + kw_len;
            if after < end && is_ident_cont(bytes[after]) {
                i += 1;
                continue;
            }
            if i > cur {
                e.emit(cur, i, TokenKind::Comment);
            }
            e.emit(i, after, TokenKind::Error);
            cur = after;
            i = after;
        }
        if cur < end {
            e.emit(cur, end, TokenKind::Comment);
        }
    }

    #[inline]
    const fn is_ident_cont(c: u8) -> bool {
        c.is_ascii_alphanumeric() || c == b'_' || c >= 0x80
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
    /// exponent, suffix) starting at `pos`, stopping before a `".."` range
    /// operator.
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
                    return scan_num_suffix(bytes, i);
                }
                b'b' | b'B' => {
                    i += 2;
                    while i < n && matches!(bytes[i], b'0' | b'1' | b'_') {
                        i += 1;
                    }
                    return scan_num_suffix(bytes, i);
                }
                b'o' | b'O' => {
                    i += 2;
                    while i < n && ((b'0'..=b'7').contains(&bytes[i]) || bytes[i] == b'_') {
                        i += 1;
                    }
                    return scan_num_suffix(bytes, i);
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
            if i + 1 < n && bytes[i] == b'.' && is_digit(bytes[i + 1]) {
                i += 1;
                while i < n && (is_digit(bytes[i]) || bytes[i] == b'_') {
                    i += 1;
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

        scan_num_suffix(bytes, i)
    }

    const fn scan_num_suffix(bytes: &[u8], mut pos: usize) -> usize {
        let n = bytes.len();
        if pos < n {
            let ch = bytes[pos];
            if matches!(ch, b'i' | b'u')
                && pos + 5 <= n
                && bytes[pos + 1] == b's'
                && bytes[pos + 2] == b'i'
                && bytes[pos + 3] == b'z'
                && bytes[pos + 4] == b'e'
                && (pos + 5 == n || !is_ident_cont(bytes[pos + 5]))
            {
                return pos + 5;
            }
            if matches!(ch, b'j' | b'J' | b'h') && (pos + 1 == n || !is_ident_cont(bytes[pos + 1]))
            {
                return pos + 1;
            }
            if matches!(ch, b'n' | b'i' | b'u' | b'f' | b'l' | b'L') {
                pos += 1;
                while pos < n && is_digit(bytes[pos]) {
                    pos += 1;
                }
            }
        }
        pos
    }

    /// Scans a backslash escape sequence starting at `'\\'` in `src[pos..]`.
    #[must_use]
    pub(crate) fn scan_escape(src: &str, pos: usize) -> usize {
        let bytes = src.as_bytes();
        let n = bytes.len();
        if pos + 1 >= n {
            return n;
        }
        match bytes[pos + 1] {
            b'x' => {
                let mut end = pos + 2;
                while end < n && end < pos + 4 && is_hex_digit(bytes[end]) {
                    end += 1;
                }
                end
            }
            b'u' => {
                let mut end = pos + 2;
                if end < n && bytes[end] == b'{' {
                    end += 1;
                    while end < n && !matches!(bytes[end], b'}' | b'\n') {
                        end += 1;
                    }
                    if end < n && bytes[end] == b'}' {
                        end += 1;
                    }
                    return end;
                }
                while end < n && end < pos + 6 && is_hex_digit(bytes[end]) {
                    end += 1;
                }
                end
            }
            b'U' => {
                let mut end = pos + 2;
                while end < n && end < pos + 10 && is_hex_digit(bytes[end]) {
                    end += 1;
                }
                end
            }
            b'0'..=b'7' => {
                let mut end = pos + 2;
                while end < n && end < pos + 4 && (b'0'..=b'7').contains(&bytes[end]) {
                    end += 1;
                }
                end
            }
            b if b >= 0x80 => {
                pos + 1
                    + src[pos + 1..]
                        .chars()
                        .next()
                        .map(char::len_utf8)
                        .unwrap_or(1)
            }
            _ => pos + 2,
        }
    }

    /// Returns `true` if the next non-horizontal-whitespace byte at `pos` is
    /// `'('`.
    #[must_use]
    pub(crate) const fn has_call_paren(src: &str, mut pos: usize) -> bool {
        let bytes = src.as_bytes();
        while pos < bytes.len() && matches!(bytes[pos], b' ' | b'\t') {
            pos += 1;
        }
        pos < bytes.len() && bytes[pos] == b'('
    }
}

#[cfg(any(
    feature = "lang-clike",
    feature = "lang-data",
    feature = "lang-js",
    feature = "lang-markup",
    feature = "lang-scripting",
    feature = "lang-shell",
))]
pub(crate) use vm_scan::*;
