mod config;
mod json;
mod yaml;

pub use config::{cmake, graphql, hcl, ini, nginx, prisma, proto, toml};
pub use json::json;
pub use yaml::yaml;

use crate::cursor::is_digit;

const fn is_hex_or_num_byte(c: u8) -> bool {
    c.is_ascii_hexdigit() || matches!(c, b'.' | b'x' | b'X' | b'+' | b'-' | b'_')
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
    if !is_digit(bytes[i]) {
        return false;
    }
    while i < bytes.len() {
        let c = bytes[i];
        if !is_hex_or_num_byte(c) {
            return false;
        }
        i += 1;
    }
    true
}
