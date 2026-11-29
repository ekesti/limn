mod helpers;

use helpers::{
    scan_c_preprocessor, scan_rust_lifetime_or_char, try_cpp_raw_string, try_php_tag,
    try_rust_custom, try_rust_string, try_zig_custom,
};

use crate::Emitter;
use crate::lang::code::CustomScanner;
use crate::lang::specs_gen::{self, C, Cpp, Cs, Glsl, Php, Rs, Zig};

impl CustomScanner for C {
    const LEAD_BYTES: &'static [u8] = b"#";

    fn scan(src: &str, pos: usize, line_start: bool, e: &mut Emitter<'_>) -> Option<usize> {
        line_start
            .then(|| scan_c_preprocessor(src, pos, specs_gen::c(), e))
            .flatten()
    }
}

impl CustomScanner for Cpp {
    const LEAD_BYTES: &'static [u8] = b"#R";

    fn scan(src: &str, pos: usize, line_start: bool, e: &mut Emitter<'_>) -> Option<usize> {
        match src.as_bytes()[pos] {
            b'#' if line_start => scan_c_preprocessor(src, pos, specs_gen::cpp(), e),
            b'R' => try_cpp_raw_string(src, pos, e),
            _ => None,
        }
    }
}

impl CustomScanner for Cs {
    const LEAD_BYTES: &'static [u8] = b"#";

    fn scan(src: &str, pos: usize, line_start: bool, e: &mut Emitter<'_>) -> Option<usize> {
        line_start
            .then(|| scan_c_preprocessor(src, pos, specs_gen::cs(), e))
            .flatten()
    }
}

impl CustomScanner for Glsl {
    const LEAD_BYTES: &'static [u8] = b"#";

    fn scan(src: &str, pos: usize, line_start: bool, e: &mut Emitter<'_>) -> Option<usize> {
        line_start
            .then(|| scan_c_preprocessor(src, pos, specs_gen::glsl(), e))
            .flatten()
    }
}

impl CustomScanner for Rs {
    const LEAD_BYTES: &'static [u8] = b"#rbc'";

    fn scan(src: &str, pos: usize, _line_start: bool, e: &mut Emitter<'_>) -> Option<usize> {
        match src.as_bytes()[pos] {
            b'#' => try_rust_custom(src, pos, e),
            b'r' | b'b' | b'c' => try_rust_string(src, pos, e),
            b'\'' => scan_rust_lifetime_or_char(src, pos, e),
            _ => None,
        }
    }
}

impl CustomScanner for Zig {
    const LEAD_BYTES: &'static [u8] = b"\\@";

    fn scan(src: &str, pos: usize, _line_start: bool, e: &mut Emitter<'_>) -> Option<usize> {
        try_zig_custom(src, pos, e)
    }
}

impl CustomScanner for Php {
    const LEAD_BYTES: &'static [u8] = b"<?";

    fn scan(src: &str, pos: usize, _line_start: bool, e: &mut Emitter<'_>) -> Option<usize> {
        try_php_tag(src, pos, e)
    }
}
