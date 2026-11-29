use core::fmt::Write as _;
use std::io;

use crate::theme::{Theme, parse_hex_rgb};
use crate::{KIND_COUNT, Registry, Token, TokenKind, tokenize_into};

/// Tokenizes `src` using `reg` and highlights it with 24-bit ANSI truecolor
/// escape sequences.
#[must_use]
pub fn ansi(reg: &Registry, src: &str, lang: &str, th: &Theme) -> String {
    let mut toks = Vec::with_capacity((src.len() / 6 + 4).min(4096));
    tokenize_into(&mut toks, src, reg.lookup(lang), Some(reg));
    let mut out = String::with_capacity(src.len() + toks.len() * 20);
    append_ansi_tokens(&mut out, src, &toks, th);
    out
}

/// Tokenizes `src` using `reg` and writes 24-bit ANSI truecolor output to `w`.
pub fn write_ansi(
    w: &mut impl io::Write,
    reg: &Registry,
    src: &str,
    lang: &str,
    th: &Theme,
) -> io::Result<()> {
    let rendered = ansi(reg, src, lang, th);
    w.write_all(rendered.as_bytes())
}

/// Renders pre-computed tokens for `src` with 24-bit ANSI truecolor escape
/// sequences.
#[must_use]
pub fn ansi_tokens(src: &str, tokens: &[Token], th: &Theme) -> String {
    let mut out = String::with_capacity(src.len() + tokens.len() * 20);
    append_ansi_tokens(&mut out, src, tokens, th);
    out
}

/// Writes pre-computed tokens for `src` with 24-bit ANSI escape sequences to
/// `w`.
pub fn write_ansi_tokens(
    w: &mut impl io::Write,
    src: &str,
    tokens: &[Token],
    th: &Theme,
) -> io::Result<()> {
    let rendered = ansi_tokens(src, tokens, th);
    w.write_all(rendered.as_bytes())
}

fn append_ansi_tokens(out: &mut String, src: &str, toks: &[Token], th: &Theme) {
    let mut seq_buf = String::with_capacity(KIND_COUNT * 20);
    let mut ranges = [(0usize, 0usize); KIND_COUNT];
    for kind in TokenKind::all_semantic() {
        let col = th.tokens[kind.index()];
        let rgb = match col.rgb {
            Some(rgb) => Some(rgb),
            None => parse_hex_rgb(col.hex),
        };
        if let Some(rgb) = rgb {
            let start = seq_buf.len();
            let _ = write!(seq_buf, "\x1b[38;2;{};{};{}m", rgb.r, rgb.g, rgb.b);
            ranges[kind.index()] = (start, seq_buf.len());
        }
    }

    for &tok in toks {
        let text = tok.text(src);
        let (s, e) = ranges[tok.kind.index()];
        if s == e {
            out.push_str(text);
        } else {
            out.push_str(&seq_buf[s..e]);
            out.push_str(text);
            out.push_str("\x1b[0m");
        }
    }
}
