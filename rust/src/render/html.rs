use core::fmt::Write as _;
use std::io;

use crate::theme::Theme;
use crate::{KIND_COUNT, Registry, Token, TokenKind, each_token};

const DEFAULT_FONT: &str =
    "normal 15px ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace";

/// Configuration for HTML rendering.
#[derive(Copy, Clone, Debug, Default)]
pub struct HtmlOptions<'a> {
    pub lang: &'a str,
    pub theme: Option<&'a Theme>,
    pub classes: bool,
    pub class_prefix: &'a str,
    pub inline: bool,
    pub hide_line_numbers: bool,
}

/// Tokenizes `src` using `reg` and returns self-contained HTML markup.
#[must_use]
pub fn html(reg: &Registry, src: &str, opts: HtmlOptions<'_>) -> String {
    let per_byte = if opts.classes { 7 } else { 10 };
    let mut out = String::with_capacity(src.len() * per_byte + 512);
    let (tag_buf, tag_ranges, multiline, tag) = begin_html(&mut out, src, opts);
    each_token(src, reg.lookup(opts.lang), Some(reg), |tok| {
        emit_html_token(&mut out, src, tok, &tag_buf, &tag_ranges);
    });
    end_html(&mut out, multiline, tag);
    out
}

/// Tokenizes `src` using `reg` and writes HTML markup to `w`.
pub fn write_html(
    w: &mut impl io::Write,
    reg: &Registry,
    src: &str,
    opts: HtmlOptions<'_>,
) -> io::Result<()> {
    let rendered = html(reg, src, opts);
    w.write_all(rendered.as_bytes())
}

/// Renders pre-computed tokens for `src` as self-contained HTML markup.
#[must_use]
pub fn html_tokens(src: &str, tokens: &[Token], opts: HtmlOptions<'_>) -> String {
    let mut out = String::with_capacity(src.len() * 3 + tokens.len() * 36 + 512);
    let (tag_buf, tag_ranges, multiline, tag) = begin_html(&mut out, src, opts);
    for &tok in tokens {
        emit_html_token(&mut out, src, tok, &tag_buf, &tag_ranges);
    }
    end_html(&mut out, multiline, tag);
    out
}

/// Writes pre-computed tokens for `src` as HTML markup to `w`.
pub fn write_html_tokens(
    w: &mut impl io::Write,
    src: &str,
    tokens: &[Token],
    opts: HtmlOptions<'_>,
) -> io::Result<()> {
    let rendered = html_tokens(src, tokens, opts);
    w.write_all(rendered.as_bytes())
}

fn begin_html(
    out: &mut String,
    src: &str,
    opts: HtmlOptions<'_>,
) -> (String, [(usize, usize); KIND_COUNT], bool, &'static str) {
    let lang = if opts.lang.is_empty() {
        "plain"
    } else {
        opts.lang
    };
    let prefix = if opts.class_prefix.is_empty() {
        "limn"
    } else {
        opts.class_prefix
    };
    let multiline = !opts.inline && src.as_bytes().contains(&b'\n');
    let line_numbers = !opts.hide_line_numbers;

    let (mode, tag) = if opts.inline {
        ("inline", "code")
    } else if multiline {
        ("multiline", "div")
    } else {
        ("oneline", "div")
    };

    let (tag_buf, tag_ranges) = build_open_tags(prefix, opts);

    out.push('<');
    out.push_str(tag);
    out.push_str(" class=\"");
    out.push_str(prefix);
    out.push(' ');
    out.push_str(prefix);
    out.push_str("-lang-");
    append_escaped_attr(out, lang);
    out.push(' ');
    out.push_str(prefix);
    out.push('-');
    out.push_str(mode);
    out.push_str("\" data-lang=\"");
    append_escaped_attr(out, lang);
    out.push('"');
    if !opts.classes {
        out.push_str(" style=\"");
        append_block_style(out, opts, mode);
        out.push('"');
    }
    out.push('>');

    if multiline {
        if opts.classes {
            out.push_str("<div class=\"");
            out.push_str(prefix);
            out.push_str("-scroll\">");
        } else {
            out.push_str("<div style=\"display:flex;overflow:auto\">");
        }
        if line_numbers {
            let lines = src.as_bytes().iter().filter(|&&b| b == b'\n').count() + 1;
            append_gutter(out, lines, prefix, opts);
        }
        if opts.classes {
            out.push_str("<div class=\"");
            out.push_str(prefix);
            out.push_str("-code\">");
        } else {
            out.push_str("<div style=\"flex:1;outline:none\">");
        }
    }

    (tag_buf, tag_ranges, multiline, tag)
}

#[inline]
fn emit_html_token(
    out: &mut String,
    src: &str,
    tok: Token,
    tag_buf: &str,
    tag_ranges: &[(usize, usize); KIND_COUNT],
) {
    let text = tok.text(src);
    let (s, e) = tag_ranges[tok.kind.index()];
    if s == e {
        append_escaped_html(out, text);
    } else {
        out.push_str(&tag_buf[s..e]);
        append_escaped_html(out, text);
        out.push_str("</span>");
    }
}

fn end_html(out: &mut String, multiline: bool, tag: &str) {
    if multiline {
        out.push_str("</div></div>");
    }
    out.push_str("</");
    out.push_str(tag);
    out.push('>');
}

fn build_open_tags(prefix: &str, opts: HtmlOptions<'_>) -> (String, [(usize, usize); KIND_COUNT]) {
    let mut buf = String::with_capacity(KIND_COUNT * 40);
    let mut ranges = [(0usize, 0usize); KIND_COUNT];
    for kind in TokenKind::all_semantic() {
        if opts.classes {
            let start = buf.len();
            buf.push_str("<span class=\"");
            buf.push_str(prefix);
            buf.push('-');
            buf.push_str(kind.as_str());
            buf.push_str("\">");
            ranges[kind.index()] = (start, buf.len());
            continue;
        }
        let col = match opts.theme {
            Some(th) => th.tokens[kind.index()].hex,
            None => "",
        };
        if col.is_empty() && kind != TokenKind::Comment {
            continue;
        }
        let start = buf.len();
        buf.push_str("<span style=\"");
        if !col.is_empty() {
            buf.push_str("color:");
            buf.push_str(col);
            if kind == TokenKind::Comment {
                buf.push_str(";font-style:italic");
            }
        } else {
            buf.push_str("font-style:italic");
        }
        buf.push_str("\">");
        ranges[kind.index()] = (start, buf.len());
    }
    (buf, ranges)
}

fn append_block_style(out: &mut String, opts: HtmlOptions<'_>, mode: &str) {
    out.push_str("white-space:pre;box-sizing:border-box;max-width:min(100%,100vw);font:");
    out.push_str(DEFAULT_FONT);
    out.push_str(";line-height:1.5;");

    if let Some(th) = opts.theme {
        out.push_str("color-scheme:");
        out.push_str(th.scheme.as_str());
        out.push(';');
        if !th.bg.is_empty() {
            out.push_str("background:");
            out.push_str(th.bg.hex);
            out.push(';');
        }
        if !th.fg.is_empty() {
            out.push_str("color:");
            out.push_str(th.fg.hex);
            out.push(';');
        }
    }

    match mode {
        "inline" => out.push_str("display:inline-block;margin:0;padding:2px 5px;border-radius:5px"),
        "oneline" => out.push_str("margin:10px 0;padding:12px 10px;border-radius:10px"),
        _ => out.push_str("margin:10px 0;padding:20px 16px;border-radius:10px"),
    }
}

fn append_gutter(out: &mut String, lines: usize, prefix: &str, opts: HtmlOptions<'_>) {
    out.push_str("<div class=\"");
    out.push_str(prefix);
    out.push_str("-numbers\"");
    if !opts.classes {
        out.push_str(
            " style=\"padding-left:5px;padding-right:12px;text-align:right;opacity:0.5;user-select:none;color:",
        );
        let col = match opts.theme {
            Some(th) => {
                let c = theme_num_color(th);
                if c.is_empty() { "inherit" } else { c }
            }
            None => "inherit",
        };
        out.push_str(col);
        out.push('"');
    }
    out.push('>');
    for i in 1..=lines {
        out.push_str("<div>");
        push_usize_dec(out, i);
        out.push_str("</div>");
    }
    out.push_str("</div>");
}

fn push_usize_dec(out: &mut String, mut v: usize) {
    let mut buf = [0u8; 20];
    let mut idx = buf.len();
    loop {
        idx -= 1;
        buf[idx] = b'0' + (v % 10) as u8;
        v /= 10;
        if v == 0 {
            break;
        }
    }
    if let Ok(s) = core::str::from_utf8(&buf[idx..]) {
        out.push_str(s);
    }
}

const fn theme_num_color(th: &Theme) -> &'static str {
    if !th.numbers.is_empty() {
        return th.numbers.hex;
    }
    th.tokens[TokenKind::Comment.index()].hex
}

/// Generates stylesheet rules for `th` matching HTML rendered with `classes:
/// true`. If `prefix` is empty, it defaults to `"limn"`.
#[must_use]
pub fn css(th: &Theme, mut prefix: &str) -> String {
    if prefix.is_empty() {
        prefix = "limn";
    }
    let mut out = String::with_capacity(768);
    let _ = write!(out, ".{prefix} {{ color-scheme: {};", th.scheme.as_str());
    if !th.bg.is_empty() {
        let _ = write!(out, " background: {};", th.bg.hex);
    }
    if !th.fg.is_empty() {
        let _ = write!(out, " color: {};", th.fg.hex);
    }
    out.push_str(" }\n");

    let num = theme_num_color(th);
    if !num.is_empty() {
        let _ = writeln!(out, ".{prefix}-numbers {{ color: {num}; }}");
    }

    for kind in TokenKind::all_semantic() {
        let col = th.tokens[kind.index()].hex;
        if col.is_empty() && kind != TokenKind::Comment {
            continue;
        }
        out.push('.');
        out.push_str(prefix);
        out.push('-');
        out.push_str(kind.as_str());
        out.push_str(" {");
        if !col.is_empty() {
            let _ = write!(out, " color: {col};");
        }
        if kind == TokenKind::Comment {
            out.push_str(" font-style: italic;");
        }
        out.push_str(" }\n");
    }
    out
}

/// Generates `--<prefix>-*` CSS custom property declarations for `th`,
/// suitable for embedding inside `:root { ... }` or a selector such as `.dark {
/// ... }`.
#[must_use]
pub fn css_vars(th: &Theme, mut prefix: &str) -> String {
    if prefix.is_empty() {
        prefix = "limn";
    }
    let mut out = String::with_capacity(512);
    if !th.bg.is_empty() {
        let _ = writeln!(out, "--{prefix}-bg: {};", th.bg.hex);
    }
    if !th.fg.is_empty() {
        let _ = writeln!(out, "--{prefix}-fg: {};", th.fg.hex);
    }
    let num = theme_num_color(th);
    if !num.is_empty() {
        let _ = writeln!(out, "--{prefix}-numbers: {num};");
    }
    for kind in TokenKind::all_semantic() {
        let col = th.tokens[kind.index()].hex;
        if !col.is_empty() {
            let _ = writeln!(out, "--{prefix}-{}: {col};", kind.as_str());
        }
    }
    out
}

fn append_escaped_html(dst: &mut String, s: &str) {
    let bytes = s.as_bytes();
    let mut last = 0;
    for (i, &c) in bytes.iter().enumerate() {
        if c > b'>' {
            continue;
        }
        let rep = match c {
            b'&' => "&amp;",
            b'<' => "&lt;",
            b'>' => "&gt;",
            _ => continue,
        };
        dst.push_str(&s[last..i]);
        dst.push_str(rep);
        last = i + 1;
    }
    dst.push_str(&s[last..]);
}

fn append_escaped_attr(dst: &mut String, s: &str) {
    let bytes = s.as_bytes();
    let mut last = 0;
    for (i, &c) in bytes.iter().enumerate() {
        if c > b'>' {
            continue;
        }
        let rep = match c {
            b'&' => "&amp;",
            b'<' => "&lt;",
            b'>' => "&gt;",
            b'"' => "&#34;",
            _ => continue,
        };
        dst.push_str(&s[last..i]);
        dst.push_str(rep);
        last = i + 1;
    }
    dst.push_str(&s[last..]);
}
