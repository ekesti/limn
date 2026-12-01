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
#[cfg(feature = "__lang")]
mod vm;
#[cfg(feature = "__lang")]
mod wordtable;

#[cfg(feature = "detect")]
pub use detect::{detect, detect_in};
pub use engine::{
    Emitter, Grammar, Registry, each_token, each_token_while, tokenize, tokenize_into,
};
#[cfg(feature = "__lang")]
pub use generated::lang;
pub use token::{KIND_COUNT, Token, TokenKind, split_lines};
