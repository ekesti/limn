//! Fast, lightweight, zero-dependency, synchronous syntax highlighter.

mod cursor;
#[cfg(feature = "detect")]
mod detect;
mod engine;
#[rustfmt::skip]
mod generated;
#[cfg(feature = "render")]
pub mod render;
#[cfg(feature = "themes")]
pub mod theme;
mod token;
#[cfg(any(
    feature = "lang-clike",
    feature = "lang-data",
    feature = "lang-js",
    feature = "lang-markup",
    feature = "lang-scripting",
    feature = "lang-shell",
))]
mod vm;
#[cfg(any(
    feature = "lang-clike",
    feature = "lang-data",
    feature = "lang-js",
    feature = "lang-markup",
    feature = "lang-scripting",
    feature = "lang-shell",
))]
mod wordtable;

#[cfg(feature = "detect")]
pub use detect::{detect, detect_in};
pub use engine::{
    Emitter, Grammar, Registry, each_token, each_token_while, tokenize, tokenize_into,
};
#[cfg(any(
    feature = "lang-clike",
    feature = "lang-data",
    feature = "lang-js",
    feature = "lang-markup",
    feature = "lang-scripting",
    feature = "lang-shell",
))]
pub use generated::lang;
pub use token::{KIND_COUNT, Token, TokenKind, split_lines};
