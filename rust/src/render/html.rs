use core::fmt::Write as _;
use std::io;

use crate::theme::{FontStyle, Theme};
use crate::{KIND_COUNT, Registry, Token, TokenKind, each_token};

/// Outer element emitted by [`HtmlRenderer`].
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub enum HtmlWrapper {
    /// Emit a semantic `<pre><code>...</code></pre>` block (default).
    #[default]
    Pre,
    /// Emit an inline `<code>...</code>` element.
    Code,
    /// Emit only inner `<span>` tokens with no outer wrapper.
    None,
}

/// Configuration for [`HtmlRenderer`].
#[derive(Copy, Clone, Debug, Default)]
pub struct HtmlOptions<'a> {
    pub theme: Option<&'a Theme>,
    pub classes: bool,
    pub class_prefix: &'a str,
    pub wrapper: HtmlWrapper,
    pub line_numbers: bool,
}

/// Reusable HTML renderer with precomputed per-token open tags.
#[derive(Clone, Debug)]
pub struct HtmlRenderer {
    prefix: String,
    classes: bool,
    wrapper: HtmlWrapper,
    line_numbers: bool,
    tag_buf: String,
    tag_ranges: [(usize, usize); KIND_COUNT],
    block_style: String,
    gutter_style: String,
}

impl HtmlRenderer {
    /// Constructs a reusable `HtmlRenderer` from `opts`.
    #[must_use]
    pub fn new(opts: HtmlOptions<'_>) -> Self {
        let prefix = if opts.class_prefix.is_empty() {
            "limn".to_owned()
        } else {
            opts.class_prefix.to_owned()
        };
        let line_numbers = opts.line_numbers && opts.wrapper == HtmlWrapper::Pre;
        let (tag_buf, tag_ranges) = build_open_tags(&prefix, opts.classes, opts.theme);
        let (block_style, gutter_style) = if !opts.classes && opts.wrapper != HtmlWrapper::None {
            (
                build_block_style(opts.theme, opts.wrapper, line_numbers),
                if line_numbers {
                    build_gutter_style(opts.theme)
                } else {
                    String::new()
                },
            )
        } else {
            (String::new(), String::new())
        };
        Self {
            prefix,
            classes: opts.classes,
            wrapper: opts.wrapper,
            line_numbers,
            tag_buf,
            tag_ranges,
            block_style,
            gutter_style,
        }
    }

    /// Tokenizes `src` using `reg` and returns HTML markup.
    #[must_use]
    pub fn highlight(&self, reg: &Registry, src: &str, lang: &str) -> String {
        let per_byte = if self.classes { 7 } else { 10 };
        let mut out = String::with_capacity(src.len() * per_byte + 256);
        self.begin(&mut out, src, lang);
        let mut esc = HtmlEscaper::new(src);
        each_token(src, reg.lookup(lang), Some(reg), |tok| {
            self.emit_token(&mut out, src, tok, &mut esc);
        });
        self.end(&mut out);
        out
    }

    /// Tokenizes `src` using `reg` and writes HTML markup to `w`.
    pub fn write_highlight(
        &self,
        w: &mut impl io::Write,
        reg: &Registry,
        src: &str,
        lang: &str,
    ) -> io::Result<()> {
        w.write_all(self.highlight(reg, src, lang).as_bytes())
    }

    /// Renders pre-computed tokens for `src` as HTML markup.
    #[must_use]
    pub fn render(&self, src: &str, tokens: &[Token]) -> String {
        let mut out = String::with_capacity(src.len() * 3 + tokens.len() * 36 + 256);
        self.begin(&mut out, src, "");
        let mut esc = HtmlEscaper::new(src);
        for &tok in tokens {
            self.emit_token(&mut out, src, tok, &mut esc);
        }
        self.end(&mut out);
        out
    }

    /// Writes pre-computed tokens for `src` as HTML markup to `w`.
    pub fn write(&self, w: &mut impl io::Write, src: &str, tokens: &[Token]) -> io::Result<()> {
        w.write_all(self.render(src, tokens).as_bytes())
    }

    fn begin(&self, out: &mut String, src: &str, lang: &str) {
        if self.wrapper == HtmlWrapper::None {
            return;
        }
        let tag = match self.wrapper {
            HtmlWrapper::Pre => "pre",
            HtmlWrapper::Code => "code",
            HtmlWrapper::None => unreachable!(),
        };
        out.push('<');
        out.push_str(tag);
        out.push_str(" class=\"");
        out.push_str(&self.prefix);
        if !lang.is_empty() {
            out.push(' ');
            out.push_str(&self.prefix);
            out.push_str("-lang-");
            append_escaped_attr(out, lang);
        }
        if self.line_numbers {
            out.push(' ');
            out.push_str(&self.prefix);
            out.push_str("-numbered");
        }
        out.push('"');
        if !lang.is_empty() {
            out.push_str(" data-lang=\"");
            append_escaped_attr(out, lang);
            out.push('"');
        }
        if !self.block_style.is_empty() {
            out.push_str(" style=\"");
            out.push_str(&self.block_style);
            out.push('"');
        }
        out.push('>');

        if self.wrapper == HtmlWrapper::Pre {
            if self.line_numbers {
                let lines = 1 + src.as_bytes().iter().filter(|&&b| b == b'\n').count();
                self.append_gutter(out, lines);
            }
            out.push_str("<code>");
        }
    }

    fn append_gutter(&self, out: &mut String, lines: usize) {
        out.push_str("<span class=\"");
        out.push_str(&self.prefix);
        out.push_str("-numbers\" aria-hidden=\"true\"");
        if !self.gutter_style.is_empty() {
            out.push_str(" style=\"");
            out.push_str(&self.gutter_style);
            out.push('"');
        }
        out.push('>');
        for i in 1..=lines {
            if i > 1 {
                out.push('\n');
            }
            let _ = write!(out, "{i}");
        }
        out.push_str("</span>");
    }

    #[inline]
    fn emit_token(&self, out: &mut String, src: &str, tok: Token, esc: &mut HtmlEscaper) {
        let start = tok.start as usize;
        let end = tok.end as usize;
        let text = &src[start..end];
        let (s, e) = self.tag_ranges[tok.kind.index()];
        if s == e {
            if esc.is_clean(start, end) {
                out.push_str(text);
            } else {
                append_escaped_html(out, text);
                esc.advance_past(src.as_bytes(), start, end);
            }
        } else {
            let open = &self.tag_buf[s..e];
            if esc.is_clean(start, end) {
                out.reserve(open.len() + text.len() + 7);
                out.push_str(open);
                out.push_str(text);
                out.push_str("</span>");
            } else {
                out.push_str(open);
                append_escaped_html(out, text);
                out.push_str("</span>");
                esc.advance_past(src.as_bytes(), start, end);
            }
        }
    }

    fn end(&self, out: &mut String) {
        match self.wrapper {
            HtmlWrapper::Pre => out.push_str("</code></pre>"),
            HtmlWrapper::Code => out.push_str("</code>"),
            HtmlWrapper::None => {}
        }
    }
}

fn build_open_tags(
    prefix: &str,
    classes: bool,
    theme: Option<&Theme>,
) -> (String, [(usize, usize); KIND_COUNT]) {
    let mut buf = String::with_capacity(KIND_COUNT * 48);
    let mut ranges = [(0usize, 0usize); KIND_COUNT];
    for kind in TokenKind::all_semantic() {
        let start = buf.len();
        if classes {
            buf.push_str("<span class=\"");
            buf.push_str(prefix);
            buf.push('-');
            buf.push_str(kind.as_str());
            buf.push_str("\">");
        } else {
            let col = theme.map(|t| t.tokens[kind.index()].as_str()).unwrap_or("");
            let style = theme
                .map(|t| t.styles[kind.index()])
                .unwrap_or(FontStyle::NONE);
            if col.is_empty() && style.is_empty() {
                continue;
            }
            buf.push_str("<span style=\"");
            let mut first = true;
            if !col.is_empty() {
                buf.push_str("color:");
                buf.push_str(col);
                first = false;
            }
            for (enabled, decl) in [
                (style.is_bold(), "font-weight:bold"),
                (style.is_italic(), "font-style:italic"),
                (style.is_underline(), "text-decoration:underline"),
            ] {
                if enabled {
                    if !first {
                        buf.push(';');
                    }
                    buf.push_str(decl);
                    first = false;
                }
            }
            buf.push_str("\">");
        }
        ranges[kind.index()] = (start, buf.len());
    }
    (buf, ranges)
}

fn build_block_style(theme: Option<&Theme>, wrapper: HtmlWrapper, line_numbers: bool) -> String {
    let mut out = String::with_capacity(128);
    let push = |out: &mut String, decl: &str| {
        if !out.is_empty() {
            out.push(';');
        }
        out.push_str(decl);
    };
    if wrapper == HtmlWrapper::Pre {
        if line_numbers {
            push(&mut out, "display:flex");
        }
        push(&mut out, "white-space:pre");
        push(&mut out, "overflow:auto");
    }
    if let Some(th) = theme {
        if !th.scheme.as_str().is_empty() {
            if !out.is_empty() {
                out.push(';');
            }
            out.push_str("color-scheme:");
            out.push_str(th.scheme.as_str());
        }
        if !th.bg.hex.is_empty() {
            if !out.is_empty() {
                out.push(';');
            }
            out.push_str("background:");
            out.push_str(&th.bg.hex);
        }
        if !th.fg.hex.is_empty() {
            if !out.is_empty() {
                out.push(';');
            }
            out.push_str("color:");
            out.push_str(&th.fg.hex);
        }
    }
    out
}

fn build_gutter_style(theme: Option<&Theme>) -> String {
    let mut out = String::from("padding-right:1em;text-align:right;user-select:none");
    if let Some(th) = theme {
        let col = theme_num_color(th);
        if !col.is_empty() {
            out.push_str(";color:");
            out.push_str(col);
        }
    }
    out
}

/// Generates stylesheet rules for `th` matching HTML rendered with `classes:
/// true`. If `prefix` is empty, it defaults to `"limn"`.
#[must_use]
pub fn css(th: &Theme, prefix: &str) -> String {
    let prefix = if prefix.is_empty() { "limn" } else { prefix };
    let mut out = String::with_capacity(768);

    if !th.scheme.as_str().is_empty() || !th.bg.hex.is_empty() || !th.fg.hex.is_empty() {
        out.push('.');
        out.push_str(prefix);
        out.push_str(" {");
        if !th.scheme.as_str().is_empty() {
            out.push_str(" color-scheme: ");
            out.push_str(th.scheme.as_str());
            out.push(';');
        }
        if !th.bg.hex.is_empty() {
            out.push_str(" background: ");
            out.push_str(&th.bg.hex);
            out.push(';');
        }
        if !th.fg.hex.is_empty() {
            out.push_str(" color: ");
            out.push_str(&th.fg.hex);
            out.push(';');
        }
        out.push_str(" }\n");
    }

    let num = theme_num_color(th);
    if !num.is_empty() {
        let _ = writeln!(out, ".{prefix}-numbers {{ color: {num}; }}");
    }

    for kind in TokenKind::all_semantic() {
        let col = th.tokens[kind.index()].as_str();
        let style = th.styles[kind.index()];
        if col.is_empty() && style.is_empty() {
            continue;
        }
        out.push('.');
        out.push_str(prefix);
        out.push('-');
        out.push_str(kind.as_str());
        out.push_str(" {");
        if !col.is_empty() {
            out.push_str(" color: ");
            out.push_str(col);
            out.push(';');
        }
        if style.is_bold() {
            out.push_str(" font-weight: bold;");
        }
        if style.is_italic() {
            out.push_str(" font-style: italic;");
        }
        if style.is_underline() {
            out.push_str(" text-decoration: underline;");
        }
        out.push_str(" }\n");
    }
    out
}

/// Generates `--<prefix>-*` CSS custom property declarations for `th`.
/// If `prefix` is empty, it defaults to `"limn"`.
#[must_use]
pub fn css_vars(th: &Theme, prefix: &str) -> String {
    let prefix = if prefix.is_empty() { "limn" } else { prefix };
    let mut out = String::with_capacity(512);

    if !th.bg.hex.is_empty() {
        let _ = writeln!(out, "--{prefix}-bg: {};", th.bg.hex);
    }
    if !th.fg.hex.is_empty() {
        let _ = writeln!(out, "--{prefix}-fg: {};", th.fg.hex);
    }
    let num = theme_num_color(th);
    if !num.is_empty() {
        let _ = writeln!(out, "--{prefix}-numbers: {num};");
    }
    for kind in TokenKind::all_semantic() {
        let col = th.tokens[kind.index()].as_str();
        if col.is_empty() {
            continue;
        }
        let _ = writeln!(out, "--{prefix}-{}: {col};", kind.as_str());
    }
    out
}

/// Generates stylesheet rules referencing `--<prefix>-*` CSS custom properties
/// emitted by [`css_vars`], matching HTML rendered with `classes: true`.
/// If `prefix` is empty, it defaults to `"limn"`.
#[must_use]
pub fn css_var_rules(prefix: &str) -> String {
    let prefix = if prefix.is_empty() { "limn" } else { prefix };
    let mut out = String::with_capacity(1024);
    let _ = writeln!(
        out,
        ".{prefix} {{ background: var(--{prefix}-bg); color: var(--{prefix}-fg); }}"
    );
    let _ = writeln!(
        out,
        ".{prefix}-numbers {{ color: var(--{prefix}-numbers); }}"
    );
    for kind in TokenKind::all_semantic() {
        let name = kind.as_str();
        if kind == TokenKind::Comment {
            let _ = writeln!(
                out,
                ".{prefix}-{name} {{ color: var(--{prefix}-{name}); font-style: italic; }}"
            );
        } else {
            let _ = writeln!(out, ".{prefix}-{name} {{ color: var(--{prefix}-{name}); }}");
        }
    }
    out
}

fn theme_num_color(th: &Theme) -> &str {
    if !th.numbers.hex.is_empty() {
        &th.numbers.hex
    } else {
        &th.tokens[TokenKind::Comment.index()].hex
    }
}

struct HtmlEscaper {
    pos: usize,
    amp: usize,
    lt: usize,
    gt: usize,
    next: usize,
}

impl HtmlEscaper {
    #[inline]
    fn new(src: &str) -> Self {
        let b = src.as_bytes();
        let amp = find_byte_from(b, 0, b'&');
        let lt = find_byte_from(b, 0, b'<');
        let gt = find_byte_from(b, 0, b'>');
        Self {
            pos: 0,
            amp,
            lt,
            gt,
            next: amp.min(lt).min(gt),
        }
    }

    #[inline]
    const fn is_clean(&self, start: usize, end: usize) -> bool {
        start >= self.pos && end <= self.next
    }

    #[inline]
    fn advance_past(&mut self, b: &[u8], start: usize, end: usize) {
        if start < self.pos {
            return;
        }
        self.pos = end;
        if self.amp < end {
            self.amp = find_byte_from(b, end, b'&');
        }
        if self.lt < end {
            self.lt = find_byte_from(b, end, b'<');
        }
        if self.gt < end {
            self.gt = find_byte_from(b, end, b'>');
        }
        self.next = self.amp.min(self.lt).min(self.gt);
    }
}

#[inline]
fn find_byte_from(bytes: &[u8], from: usize, needle: u8) -> usize {
    if from >= bytes.len() {
        return bytes.len();
    }
    crate::cursor::find_byte(&bytes[from..], needle)
        .map(|i| from + i)
        .unwrap_or(bytes.len())
}

fn append_escaped_html(out: &mut String, s: &str) {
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
        out.push_str(&s[last..i]);
        out.push_str(rep);
        last = i + 1;
    }
    out.push_str(&s[last..]);
}

fn append_escaped_attr(out: &mut String, s: &str) {
    for &c in s.as_bytes() {
        match c {
            b'&' => out.push_str("&amp;"),
            b'<' => out.push_str("&lt;"),
            b'>' => out.push_str("&gt;"),
            b'"' => out.push_str("&#34;"),
            _ => out.push(c as char),
        }
    }
}
