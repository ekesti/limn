use std::sync::OnceLock;

use crate::cursor::{find_byte, find_bytes, is_digit};
use crate::{Emitter, Grammar, TokenKind};

static MD_GRAM: OnceLock<Grammar> = OnceLock::new();

fn first_word(s: &str) -> &str {
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() && matches!(bytes[i], b' ' | b'\t') {
        i += 1;
    }
    let start = i;
    while i < bytes.len() && !matches!(bytes[i], b' ' | b'\t' | b'\r') {
        i += 1;
    }
    &s[start..i]
}

fn match_fence_open(bytes: &[u8], pos: usize) -> Option<(u8, usize, usize, usize, usize)> {
    let n = bytes.len();
    let mut i = pos;
    while i < n && i < pos + 3 && bytes[i] == b' ' {
        i += 1;
    }
    if i >= n || !matches!(bytes[i], b'`' | b'~') {
        return None;
    }
    let fc = bytes[i];
    let start = i;
    while i < n && bytes[i] == fc {
        i += 1;
    }
    if i - start < 3 {
        return None;
    }
    let le = match find_byte(&bytes[i..], b'\n') {
        Some(nl) => i + nl,
        None => n,
    };
    if fc == b'`' && find_byte(&bytes[i..le], b'`').is_some() {
        return None;
    }
    Some((fc, i - start, i, le, le))
}

fn find_fence_close(
    bytes: &[u8],
    start: usize,
    fence_char: u8,
    min_len: usize,
) -> (usize, usize, usize) {
    let n = bytes.len();
    let mut pos = start;
    while pos < n {
        let le = match find_byte(&bytes[pos..], b'\n') {
            Some(nl) => pos + nl,
            None => n,
        };
        let mut i = pos;
        while i < le && i < pos + 3 && bytes[i] == b' ' {
            i += 1;
        }
        let mut cnt = 0;
        while i + cnt < le && bytes[i + cnt] == fence_char {
            cnt += 1;
        }
        if cnt >= min_len && bytes[i + cnt..le].iter().all(u8::is_ascii_whitespace) {
            return (pos, pos, le);
        }
        if le == n {
            break;
        }
        pos = le + 1;
    }
    (n, n, n)
}

const fn is_thematic_break(line: &[u8]) -> bool {
    if line.len() < 3 {
        return false;
    }
    let ch = line[0];
    if !matches!(ch, b'-' | b'*' | b'_') {
        return false;
    }
    let mut count = 0;
    let mut i = 0;
    while i < line.len() {
        if line[i] == ch {
            count += 1;
        } else if !matches!(line[i], b' ' | b'\t') {
            return false;
        }
        i += 1;
    }
    count >= 3
}

fn scan_markdown_line(src: &str, start: usize, end: usize, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let mut i = start;
    while i < end && i < start + 3 && bytes[i] == b' ' {
        i += 1;
    }
    if i >= end {
        return;
    }

    if bytes[i] == b'#' {
        let mut h = i;
        while h < end && h < i + 6 && bytes[h] == b'#' {
            h += 1;
        }
        if h == end || matches!(bytes[h], b' ' | b'\t') {
            e.emit(i, end, TokenKind::Section);
            return;
        }
    }

    if is_thematic_break(&bytes[i..end]) {
        e.emit(i, end, TokenKind::Comment);
        return;
    }

    if bytes[i] == b'>' {
        e.emit(i, end, TokenKind::Comment);
        return;
    }

    if matches!(bytes[i], b'-' | b'*' | b'+') && i + 1 < end && bytes[i + 1] == b' ' {
        e.emit(i, i + 1, TokenKind::Operator);
        i += 2;
    } else if is_digit(bytes[i]) {
        let mut d = i;
        while d < end && is_digit(bytes[d]) {
            d += 1;
        }
        if d + 1 < end && matches!(bytes[d], b'.' | b')') && bytes[d + 1] == b' ' {
            e.emit(i, d + 1, TokenKind::Operator);
            i = d + 2;
        }
    }

    while i < end && !e.stopped() {
        match bytes[i] {
            b'\\' => {
                if i + 1 < end {
                    e.emit(i, i + 2, TokenKind::Escape);
                    i += 2;
                } else {
                    i += 1;
                }
            }
            b'`' => {
                let mut ticks = 0;
                while i + ticks < end && bytes[i + ticks] == b'`' {
                    ticks += 1;
                }
                let close_seq = &bytes[i..i + ticks];
                if let Some(idx) = find_bytes(&bytes[i + ticks..end], close_seq) {
                    let ce = i + ticks + idx + ticks;
                    e.emit(i, ce, TokenKind::String);
                    i = ce;
                } else if i + ticks < end {
                    e.emit(i, end, TokenKind::String);
                    i = end;
                } else {
                    i += ticks;
                }
            }
            b'*' => {
                if i + 1 < end && bytes[i + 1] == b'*' {
                    if let Some(idx) = find_bytes(&bytes[i + 2..end], b"**")
                        && idx > 0
                    {
                        e.emit(i, i + 2 + idx + 2, TokenKind::Keyword);
                        i += 2 + idx + 2;
                        continue;
                    }
                    if i + 2 < end && !matches!(bytes[i + 2], b' ' | b'\t' | b'*') {
                        e.emit(i, end, TokenKind::Keyword);
                        i = end;
                        continue;
                    }
                }
                if let Some(idx) = find_byte(&bytes[i + 1..end], b'*')
                    && idx > 0
                {
                    e.emit(i, i + 1 + idx + 1, TokenKind::Type);
                    i += 1 + idx + 1;
                    continue;
                }
                i += 1;
            }
            b'~' => {
                if i + 1 < end && bytes[i + 1] == b'~' {
                    if let Some(idx) = find_bytes(&bytes[i + 2..end], b"~~")
                        && idx > 0
                    {
                        e.emit(i, i + 2 + idx + 2, TokenKind::Deleted);
                        i += 2 + idx + 2;
                        continue;
                    }
                    if i + 2 < end && !matches!(bytes[i + 2], b' ' | b'\t' | b'~') {
                        e.emit(i, end, TokenKind::Deleted);
                        i = end;
                        continue;
                    }
                }
                i += 1;
            }
            b'[' => {
                if let Some(rb) = find_byte(&bytes[i + 1..end], b']') {
                    let close_bracket = i + 1 + rb;
                    if close_bracket + 1 < end && bytes[close_bracket + 1] == b'(' {
                        if let Some(rp) = find_byte(&bytes[close_bracket + 2..end], b')') {
                            e.emit(i, close_bracket + 1, TokenKind::Func);
                            e.emit(close_bracket + 1, close_bracket + 2, TokenKind::Punctuation);
                            e.emit(close_bracket + 2, close_bracket + 2 + rp, TokenKind::String);
                            e.emit(
                                close_bracket + 2 + rp,
                                close_bracket + 2 + rp + 1,
                                TokenKind::Punctuation,
                            );
                            i = close_bracket + 2 + rp + 1;
                            continue;
                        }
                        e.emit(i, close_bracket + 1, TokenKind::Func);
                        e.emit(close_bracket + 1, close_bracket + 2, TokenKind::Punctuation);
                        if close_bracket + 2 < end {
                            e.emit(close_bracket + 2, end, TokenKind::String);
                        }
                        i = end;
                        continue;
                    }
                }
                i += 1;
            }
            _ => i += 1,
        }
    }
}

fn scan_markdown(src: &str, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut pos = 0;
    while pos < n && !e.stopped() {
        if let Some((fence_char, fence_len, info_start, info_end, line_end)) =
            match_fence_open(bytes, pos)
        {
            e.emit(pos, info_start, TokenKind::Keyword);
            let lang_name = first_word(&src[info_start..info_end]);
            if info_end > info_start {
                e.emit(info_start, info_end, TokenKind::Type);
            }

            let mut body_start = line_end;
            if body_start < n && bytes[body_start] == b'\n' {
                body_start += 1;
            }
            let (body_end, close_start, close_end) =
                find_fence_close(bytes, body_start, fence_char, fence_len);
            if body_end > body_start {
                if !lang_name.is_empty() {
                    let g = e.lookup(lang_name);
                    e.embed(src, body_start, body_end, g, TokenKind::Plain);
                } else {
                    e.emit(body_start, body_end, TokenKind::Plain);
                }
            }
            if close_end > close_start {
                e.emit(close_start, close_end, TokenKind::Keyword);
                pos = close_end;
            } else {
                pos = n;
            }
            if pos < n && bytes[pos] == b'\n' {
                pos += 1;
            }
            continue;
        }

        let nl = find_byte(&bytes[pos..], b'\n');
        let line_end = match nl {
            Some(idx) => pos + idx,
            None => n,
        };
        scan_markdown_line(src, pos, line_end, e);
        if nl.is_none() {
            break;
        }
        pos = line_end + 1;
    }
}

/// Returns the Markdown grammar (including fenced code block embedding).
#[must_use]
pub fn md() -> &'static Grammar {
    MD_GRAM.get_or_init(|| Grammar::new("md", &["markdown"], scan_markdown))
}
