//! HTML and 24-bit ANSI terminal renderers for limn.

mod ansi;
mod html;

pub use ansi::{AnsiOptions, AnsiRenderer};
pub use html::{HtmlOptions, HtmlRenderer, HtmlWrapper, css, css_var_rules, css_vars};
