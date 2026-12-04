use std::io;

use crate::theme::{FontStyle, Theme, parse_hex_rgb};
use crate::{KIND_COUNT, Registry, Token, TokenKind, each_token};

/// Configuration for [`AnsiRenderer`].
#[derive(Copy, Clone, Debug, Default)]
pub struct AnsiOptions<'a> {
    pub theme: Option<&'a Theme>,
}

/// Reusable 24-bit ANSI truecolor renderer with precomputed escape sequences.
#[derive(Clone, Debug)]
pub struct AnsiRenderer {
    seq_buf: String,
    ranges: [(usize, usize); KIND_COUNT],
}

impl AnsiRenderer {
    /// Constructs a reusable `AnsiRenderer` from `opts`.
    #[must_use]
    pub fn new(opts: AnsiOptions<'_>) -> Self {
        let (seq_buf, ranges) = build_ansi_seqs(opts.theme);
        Self { seq_buf, ranges }
    }

    /// Tokenizes `src` using `reg` and returns 24-bit ANSI truecolor output.
    #[must_use]
    pub fn highlight(&self, reg: &Registry, src: &str, lang: &str) -> String {
        let mut out = String::with_capacity(src.len() * 4 + 64);
        each_token(src, reg.lookup(lang), Some(reg), |tok| {
            self.emit_token(&mut out, src, tok);
        });
        out
    }

    /// Tokenizes `src` using `reg` and writes 24-bit ANSI output to `w`.
    pub fn write_highlight(
        &self,
        w: &mut impl io::Write,
        reg: &Registry,
        src: &str,
        lang: &str,
    ) -> io::Result<()> {
        w.write_all(self.highlight(reg, src, lang).as_bytes())
    }

    /// Renders pre-computed tokens for `src` with 24-bit ANSI escape sequences.
    #[must_use]
    pub fn render(&self, src: &str, tokens: &[Token]) -> String {
        let mut out = String::with_capacity(src.len() + tokens.len() * 20);
        for &tok in tokens {
            self.emit_token(&mut out, src, tok);
        }
        out
    }

    /// Writes pre-computed tokens for `src` with 24-bit ANSI escape sequences
    /// to `w`.
    pub fn write(&self, w: &mut impl io::Write, src: &str, tokens: &[Token]) -> io::Result<()> {
        w.write_all(self.render(src, tokens).as_bytes())
    }

    #[inline]
    fn emit_token(&self, out: &mut String, src: &str, tok: Token) {
        let text = tok.text(src);
        let (s, e) = self.ranges[tok.kind.index()];
        if s == e {
            out.push_str(text);
        } else {
            out.push_str(&self.seq_buf[s..e]);
            out.push_str(text);
            out.push_str("\x1b[0m");
        }
    }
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
    out.push_str(core::str::from_utf8(&buf[idx..]).unwrap());
}

fn build_ansi_seqs(th: Option<&Theme>) -> (String, [(usize, usize); KIND_COUNT]) {
    let mut seq_buf = String::with_capacity(KIND_COUNT * 28);
    let mut ranges = [(0usize, 0usize); KIND_COUNT];
    for kind in TokenKind::all_semantic() {
        let style = th
            .map(|t| t.styles[kind.index()])
            .unwrap_or(FontStyle::NONE);
        let rgb = th.and_then(|t| {
            let col = &t.tokens[kind.index()];
            col.rgb.or_else(|| parse_hex_rgb(&col.hex))
        });
        if rgb.is_none() && style.is_empty() {
            continue;
        }
        let start = seq_buf.len();
        seq_buf.push_str("\x1b[");
        let mut first = true;
        let mut push_param = |s: &str| {
            if !first {
                seq_buf.push(';');
            }
            seq_buf.push_str(s);
            first = false;
        };
        if style.is_bold() {
            push_param("1");
        }
        if style.is_italic() {
            push_param("3");
        }
        if style.is_underline() {
            push_param("4");
        }
        if let Some(rgb) = rgb {
            push_param("38;2;");
            push_u8_dec(&mut seq_buf, rgb.r);
            seq_buf.push(';');
            push_u8_dec(&mut seq_buf, rgb.g);
            seq_buf.push(';');
            push_u8_dec(&mut seq_buf, rgb.b);
        }
        seq_buf.push('m');
        ranges[kind.index()] = (start, seq_buf.len());
    }
    (seq_buf, ranges)
}
