mod config;
mod json;
mod yaml;

pub use config::{cmake, ini, nginx, toml};
pub use json::json;
pub use yaml::yaml;

use crate::cursor::is_digit;

pub(super) const fn is_hex_or_num_byte(c: u8) -> bool {
    c.is_ascii_hexdigit() || matches!(c, b'.' | b'x' | b'X' | b'+' | b'-' | b'_')
}

const fn is_radix_digit(c: u8, hex: bool) -> bool {
    if hex {
        c.is_ascii_hexdigit()
    } else {
        is_digit(c)
    }
}

const fn scan_digit_run(bytes: &[u8], mut i: usize, hex: bool) -> Option<usize> {
    if i >= bytes.len() || !is_radix_digit(bytes[i], hex) {
        return None;
    }
    i += 1;
    while i < bytes.len() {
        let c = bytes[i];
        if is_radix_digit(c, hex) {
            i += 1;
        } else if c == b'_' {
            if i + 1 >= bytes.len() || !is_radix_digit(bytes[i + 1], hex) {
                return None;
            }
            i += 1;
        } else {
            break;
        }
    }
    Some(i)
}

const fn looks_like_number(bytes: &[u8]) -> bool {
    if bytes.is_empty() {
        return false;
    }
    let mut i = 0;
    if matches!(bytes[0], b'-' | b'+') {
        i += 1;
        if i >= bytes.len() {
            return false;
        }
    }
    if i + 1 < bytes.len() && bytes[i] == b'0' && matches!(bytes[i + 1], b'x' | b'X') {
        return matches!(scan_digit_run(bytes, i + 2, true), Some(end) if end == bytes.len());
    }
    let Some(mut i) = scan_digit_run(bytes, i, false) else {
        return false;
    };
    if i < bytes.len() && bytes[i] == b'.' {
        let Some(next) = scan_digit_run(bytes, i + 1, false) else {
            return false;
        };
        i = next;
    }
    if i < bytes.len() && matches!(bytes[i], b'e' | b'E') {
        i += 1;
        if i < bytes.len() && matches!(bytes[i], b'+' | b'-') {
            i += 1;
        }
        let Some(next) = scan_digit_run(bytes, i, false) else {
            return false;
        };
        i = next;
    }
    i == bytes.len()
}
