//! Tiny, fast, zero-dependency, synchronous syntax highlighter.

pub mod cursor;
#[cfg(feature = "detect")]
mod detect;
mod engine;
#[cfg(any(
    feature = "lang-clike",
    feature = "lang-js",
    feature = "lang-scripting",
    feature = "lang-data",
    feature = "lang-markup",
    feature = "lang-shell",
))]
pub mod lang;
pub mod machine;
#[cfg(feature = "render")]
pub mod render;
#[cfg(feature = "themes")]
pub mod theme;
mod token;
mod wordtable;

#[cfg(feature = "detect")]
pub use detect::detect;
pub use engine::{
    Emitter, Grammar, Registry, each_token, each_token_while, tokenize, tokenize_into,
};
pub use token::{KIND_COUNT, Token, TokenKind, split_lines};
pub use wordtable::{WordGroup, WordTable};
