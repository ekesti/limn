mod helpers;

use helpers::{
    scan_c_preprocessor, scan_rust_lifetime_or_char, try_cpp_raw_string, try_php_tag,
    try_rust_custom, try_rust_string, try_zig_custom,
};

use crate::lang::code::define_code_lang;
use crate::lang::specs_gen;

define_code_lang! {
    /// Returns the Go grammar.
    go(specs_gen::Go)
}

define_code_lang! {
    /// Returns the C grammar.
    c(specs_gen::C, b"#", |src, pos, ls, e| ls.then(|| scan_c_preprocessor(src, pos, c(), e)).flatten())
}

define_code_lang! {
    /// Returns the C++ grammar.
    cpp(specs_gen::Cpp, b"#R", |src, pos, ls, e| match src.as_bytes()[pos] {
        b'#' if ls => scan_c_preprocessor(src, pos, cpp(), e),
        b'R' => try_cpp_raw_string(src, pos, e),
        _ => None,
    })
}

define_code_lang! {
    /// Returns the C# grammar.
    cs(specs_gen::Cs, b"#", |src, pos, ls, e| ls.then(|| scan_c_preprocessor(src, pos, cs(), e)).flatten())
}

define_code_lang! {
    /// Returns the Java grammar.
    java(specs_gen::Java)
}

define_code_lang! {
    /// Returns the Kotlin grammar.
    kt(specs_gen::Kt)
}

define_code_lang! {
    /// Returns the Swift grammar.
    swift(specs_gen::Swift)
}

define_code_lang! {
    /// Returns the Rust grammar.
    rs(specs_gen::Rs, b"#rbc'", |src, pos, _, e| match src.as_bytes()[pos] {
        b'#' => try_rust_custom(src, pos, e),
        b'r' | b'b' | b'c' => try_rust_string(src, pos, e),
        b'\'' => scan_rust_lifetime_or_char(src, pos, e),
        _ => None,
    })
}

define_code_lang! {
    /// Returns the Zig grammar.
    zig(specs_gen::Zig, b"\\@", |src, pos, _, e| try_zig_custom(src, pos, e))
}

define_code_lang! {
    /// Returns the Dart grammar.
    dart(specs_gen::Dart)
}

define_code_lang! {
    /// Returns the PHP grammar.
    php(specs_gen::Php, b"<?", |src, pos, _, e| try_php_tag(src, pos, e))
}

define_code_lang! {
    /// Returns the SQL grammar.
    sql(specs_gen::Sql)
}

define_code_lang! {
    /// Returns the Scala grammar.
    scala(specs_gen::Scala)
}

define_code_lang! {
    /// Returns the Groovy grammar.
    groovy(specs_gen::Groovy)
}

define_code_lang! {
    /// Returns the GLSL shader grammar.
    glsl(specs_gen::Glsl, b"#", |src, pos, ls, e| ls.then(|| scan_c_preprocessor(src, pos, glsl(), e)).flatten())
}

define_code_lang! {
    /// Returns the WebGPU Shading Language grammar.
    wgsl(specs_gen::Wgsl)
}

define_code_lang! {
    /// Returns the Solidity grammar.
    solidity(specs_gen::Solidity)
}

define_code_lang! {
    /// Returns the Gleam grammar.
    gleam(specs_gen::Gleam)
}
