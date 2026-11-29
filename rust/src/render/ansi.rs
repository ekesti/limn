use std::io;

use crate::theme::{Theme, parse_hex_rgb};
use crate::{KIND_COUNT, Registry, Token, TokenKind, each_token};

/// Tokenizes `src` using `reg` and highlights it with 24-bit ANSI truecolor
/// escape sequences.
#[must_use]
pub fn ansi(reg: &Registry, src: &str, lang: &str, th: &Theme) -> String {
    let (seq_buf, ranges) = build_ansi_seqs(th);
    let mut out = String::with_capacity(src.len() * 4 + 64);
    each_token(src, reg.lookup(lang), Some(reg), |tok| {
        emit_ansi_token(&mut out, src, tok, &seq_buf, &ranges);
    });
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
    let (seq_buf, ranges) = build_ansi_seqs(th);
    let mut out = String::with_capacity(src.len() + tokens.len() * 20);
    for &tok in tokens {
        emit_ansi_token(&mut out, src, tok, &seq_buf, &ranges);
    }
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

fn push_u8_dec(out: &mut String, mut v: u8) {
    let mut buf = [0u8; 3];
    let mut idx = 3;
    loop {
        idx -= 1;
        buf[idx] = b'0' + (v % 10);
        v /= 10;
        if v == 0 {
            break;
        }
    }
    if let Ok(s) = core::str::from_utf8(&buf[idx..]) {
        out.push_str(s);
    }
}

fn build_ansi_seqs(th: &Theme) -> (String, [(usize, usize); KIND_COUNT]) {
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
            seq_buf.push_str("\x1b[38;2;");
            push_u8_dec(&mut seq_buf, rgb.r);
            seq_buf.push(';');
            push_u8_dec(&mut seq_buf, rgb.g);
            seq_buf.push(';');
            push_u8_dec(&mut seq_buf, rgb.b);
            seq_buf.push('m');
            ranges[kind.index()] = (start, seq_buf.len());
        }
    }
    (seq_buf, ranges)
}

#[inline]
fn emit_ansi_token(
    out: &mut String,
    src: &str,
    tok: Token,
    seq_buf: &str,
    ranges: &[(usize, usize); KIND_COUNT],
) {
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
