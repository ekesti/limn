use crate::{Emitter, TokenKind};

/// Zero-allocation byte scanner over a source string slice.
#[derive(Copy, Clone, Debug)]
pub struct Cursor<'a> {
    pub src: &'a str,
    pub pos: usize,
}

impl<'a> Cursor<'a> {
    /// Creates a cursor positioned at the start of `src`.
    #[must_use]
    pub const fn new(src: &'a str) -> Self {
        Self { src, pos: 0 }
    }

    /// Returns `true` if `pos` has reached the end of `src`.
    #[must_use]
    pub const fn eof(&self) -> bool {
        self.pos >= self.src.len()
    }

    /// Returns the byte at `pos`, or `0` at EOF.
    #[must_use]
    pub fn peek(&self) -> u8 {
        self.src.as_bytes().get(self.pos).copied().unwrap_or(0)
    }

    /// Returns the byte at `pos + offset`, or `0` if out of bounds.
    #[must_use]
    pub fn peek_at(&self, offset: isize) -> u8 {
        let Some(idx) = self.pos.checked_add_signed(offset) else {
            return 0;
        };
        self.src.as_bytes().get(idx).copied().unwrap_or(0)
    }

    /// Advances `pos` by `n` bytes, clamped to `src.len()`.
    pub fn advance(&mut self, n: usize) {
        self.pos = (self.pos + n).min(self.src.len());
    }

    /// Returns `true` if `src[pos..]` starts with `prefix`.
    #[must_use]
    pub fn has_prefix(&self, prefix: &str) -> bool {
        self.src.as_bytes()[self.pos..].starts_with(prefix.as_bytes())
    }

    /// Returns `true` if `src[pos..]` starts with ASCII case-insensitive
    /// `prefix`.
    #[must_use]
    pub fn has_prefix_fold(&self, prefix: &str) -> bool {
        let rest = &self.src.as_bytes()[self.pos..];
        let p = prefix.as_bytes();
        rest.len() >= p.len() && rest[..p.len()].eq_ignore_ascii_case(p)
    }

    /// Skips horizontal ASCII whitespace (`' '` and `'\t'`).
    pub const fn skip_spaces(&mut self) {
        let bytes = self.src.as_bytes();
        while self.pos < bytes.len() && matches!(bytes[self.pos], b' ' | b'\t') {
            self.pos += 1;
        }
    }

    /// Skips ASCII whitespace (`' '`, `'\t'`, `'\n'`, `'\r'`).
    pub const fn skip_whitespace(&mut self) {
        let bytes = self.src.as_bytes();
        while self.pos < bytes.len() && matches!(bytes[self.pos], b' ' | b'\t' | b'\n' | b'\r') {
            self.pos += 1;
        }
    }

    /// Advances `pos` to the next `'\n'` (without consuming `'\n'`) or EOF.
    pub fn skip_line(&mut self) {
        if self.pos >= self.src.len() {
            return;
        }
        if let Some(idx) = find_byte(&self.src.as_bytes()[self.pos..], b'\n') {
            self.pos += idx;
        } else {
            self.pos = self.src.len();
        }
    }

    /// Advances `pos` past the next occurrence of `delim`, or to EOF if absent.
    pub fn scan_until(&mut self, delim: &str) -> bool {
        if self.pos >= self.src.len() {
            return false;
        }
        if let Some(idx) = find_bytes(&self.src.as_bytes()[self.pos..], delim.as_bytes()) {
            self.pos += idx + delim.len();
            true
        } else {
            self.pos = self.src.len();
            false
        }
    }

    /// Advances `pos` past the next occurrence of byte `b`, or to EOF if
    /// absent.
    pub fn scan_until_byte(&mut self, b: u8) -> bool {
        if self.pos >= self.src.len() {
            return false;
        }
        if let Some(idx) = find_byte(&self.src.as_bytes()[self.pos..], b) {
            self.pos += idx + 1;
            true
        } else {
            self.pos = self.src.len();
            false
        }
    }

    /// Scans a quoted string starting at `pos` (which must point to `quote`).
    pub fn scan_quoted(&mut self, quote: u8, multiline: bool, raw: bool) {
        let bytes = self.src.as_bytes();
        if self.pos >= bytes.len() || bytes[self.pos] != quote {
            return;
        }
        self.pos += 1;
        if raw && multiline {
            self.scan_until_byte(quote);
            return;
        }
        while self.pos < bytes.len() {
            let ch = bytes[self.pos];
            if ch == quote {
                self.pos += 1;
                return;
            }
            if ch == b'\n' && !multiline {
                return;
            }
            if ch == b'\\' && !raw {
                self.pos += 1;
                if self.pos < bytes.len() {
                    if bytes[self.pos] == b'\n' && !multiline {
                        return;
                    }
                    self.pos += 1;
                }
                continue;
            }
            self.pos += 1;
        }
    }

    /// Scans a balanced delimited region starting immediately after the opening
    /// byte, tracking nesting depth of `open`/`close`.
    pub fn scan_balanced(&mut self, open: u8, close: u8, handle_quotes: bool) -> bool {
        let bytes = self.src.as_bytes();
        let mut depth = 1usize;
        while self.pos < bytes.len() && depth > 0 {
            let ch = bytes[self.pos];
            if ch == open {
                depth += 1;
                self.pos += 1;
            } else if ch == close {
                depth -= 1;
                self.pos += 1;
                if depth == 0 {
                    return true;
                }
            } else if handle_quotes && matches!(ch, b'"' | b'\'' | b'`') {
                self.scan_quoted(ch, ch == b'`', ch == b'`');
            } else {
                self.pos += 1;
            }
        }
        depth == 0
    }

    /// Consumes a standard identifier `[A-Za-z_][A-Za-z0-9_]*` (including
    /// non-ASCII UTF-8 bytes).
    pub const fn scan_ident(&mut self) -> (usize, usize) {
        let bytes = self.src.as_bytes();
        let start = self.pos;
        while self.pos < bytes.len() && is_ident_cont(bytes[self.pos]) {
            self.pos += 1;
        }
        (start, self.pos)
    }

    /// Scans a nested block comment starting after the opening `open`
    /// delimiter.
    pub fn scan_nested_comment(&mut self, open: &str, close: &str) {
        let bytes = self.src.as_bytes();
        let open_b = open.as_bytes();
        let close_b = close.as_bytes();
        let mut depth = 1usize;
        while self.pos < bytes.len() && depth > 0 {
            let Some(close_idx) = find_bytes(&bytes[self.pos..], close_b) else {
                self.pos = bytes.len();
                return;
            };
            if let Some(open_idx) = find_bytes(&bytes[self.pos..self.pos + close_idx], open_b) {
                depth += 1;
                self.pos += open_idx + open_b.len();
                continue;
            }
            depth -= 1;
            self.pos += close_idx + close_b.len();
        }
    }
}

/// Searches `haystack` for the first occurrence of byte `needle`.
#[inline]
#[must_use]
pub fn find_byte(haystack: &[u8], needle: u8) -> Option<usize> {
    haystack.iter().position(|&b| b == needle)
}

/// Searches `haystack` for the first occurrence of subslice `needle`.
#[inline]
#[must_use]
pub fn find_bytes(haystack: &[u8], needle: &[u8]) -> Option<usize> {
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

/// Emits a comment span `[start, end)` while highlighting standalone
/// `TODO`, `FIXME`, `BUG`, `XXX`, and `HACK` markers as [`TokenKind::Error`].
pub fn emit_comment_with_todo(src: &str, start: usize, end: usize, e: &mut Emitter<'_>) {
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

/// Returns `true` if `c` is an ASCII identifier start byte or non-ASCII UTF-8
/// byte.
#[inline]
#[must_use]
pub const fn is_ident_start(c: u8) -> bool {
    c.is_ascii_alphabetic() || c == b'_' || c >= 0x80
}

/// Returns `true` if `c` is an ASCII identifier continuation byte or non-ASCII
/// UTF-8 byte.
#[inline]
#[must_use]
pub const fn is_ident_cont(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'_' || c >= 0x80
}

/// Returns `true` if `c` is an ASCII decimal digit.
#[inline]
#[must_use]
pub const fn is_digit(c: u8) -> bool {
    c.is_ascii_digit()
}

/// Returns `true` if `c` is an ASCII hexadecimal digit.
#[inline]
#[must_use]
pub const fn is_hex_digit(c: u8) -> bool {
    c.is_ascii_hexdigit()
}

/// Scans a numeric literal (decimal, `0x`/`0b`/`0o`, leading-dot float,
/// exponent, suffix) starting at `pos`, stopping before a `".."` range
/// operator.
#[must_use]
pub fn scan_number(src: &str, pos: usize) -> usize {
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
        if i + 1 < n && bytes[i] == b'.' && bytes[i + 1] != b'.' && is_digit(bytes[i + 1]) {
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
    if pos < n && matches!(bytes[pos], b'n' | b'i' | b'u' | b'f' | b'l' | b'L') {
        pos += 1;
        while pos < n && is_digit(bytes[pos]) {
            pos += 1;
        }
    }
    pos
}

/// Scans a backslash escape sequence starting at `'\\'` in `src[pos..]`.
#[must_use]
pub fn scan_escape(src: &str, pos: usize) -> usize {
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
        _ => pos + 2,
    }
}

/// Returns `true` if the next non-horizontal-whitespace byte at `pos` is `'('`.
#[must_use]
pub const fn has_call_paren(src: &str, mut pos: usize) -> bool {
    let bytes = src.as_bytes();
    while pos < bytes.len() && matches!(bytes[pos], b' ' | b'\t') {
        pos += 1;
    }
    pos < bytes.len() && bytes[pos] == b'('
}

/// Classifies an uppercase-starting identifier as [`TokenKind::Type`] (mixed
/// case) or [`TokenKind::Constant`] (all-caps, length >= 2), or
/// [`TokenKind::Plain`] otherwise.
#[must_use]
pub fn classify_upper(w: &str) -> TokenKind {
    let bytes = w.as_bytes();
    if bytes.is_empty() || !bytes[0].is_ascii_uppercase() {
        return TokenKind::Plain;
    }
    for &b in &bytes[1..] {
        if b.is_ascii_lowercase() {
            return TokenKind::Type;
        }
    }
    if bytes.len() >= 2 && is_all_caps_ident(bytes) {
        return TokenKind::Constant;
    }
    TokenKind::Plain
}

const fn is_all_caps_ident(bytes: &[u8]) -> bool {
    let mut has_upper = false;
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if b.is_ascii_uppercase() {
            has_upper = true;
        } else if !b.is_ascii_digit() && b != b'_' {
            return false;
        }
        i += 1;
    }
    has_upper
}
