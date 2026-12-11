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

const NO_MERGE_GROUP: u8 = 0xff;

/// Reusable HTML renderer with precomputed per-token open tags.
#[derive(Clone, Debug)]
pub struct HtmlRenderer {
    prefix: String,
    classes: bool,
    wrapper: HtmlWrapper,
    line_numbers: bool,
    tag_buf: String,
    tag_ranges: [(usize, usize); KIND_COUNT],
    merge_groups: [u8; KIND_COUNT],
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
        let (tag_buf, tag_ranges, merge_groups) =
            build_open_tags(&prefix, opts.classes, opts.theme);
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
            merge_groups,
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
        let mut w = HtmlWriter::new(self, src);
        each_token(src, reg.lookup(lang), Some(reg), |tok| {
            w.write_token(&mut out, tok);
        });
        w.finish(&mut out);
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
        let mut w = HtmlWriter::new(self, src);
        for &tok in tokens {
            w.write_token(&mut out, tok);
        }
        w.finish(&mut out);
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

    fn end(&self, out: &mut String) {
        match self.wrapper {
            HtmlWrapper::Pre => out.push_str("</code></pre>"),
            HtmlWrapper::Code => out.push_str("</code>"),
            HtmlWrapper::None => {}
        }
    }
}

struct HtmlWriter<'a> {
    renderer: &'a HtmlRenderer,
    src: &'a str,
    esc: HtmlEscaper,
    open_group: u8,
    ws_start: usize,
    ws_end: usize,
}

impl<'a> HtmlWriter<'a> {
    #[inline]
    fn new(renderer: &'a HtmlRenderer, src: &'a str) -> Self {
        Self {
            renderer,
            src,
            esc: HtmlEscaper::new(src),
            open_group: 0,
            ws_start: 0,
            ws_end: 0,
        }
    }

    #[inline]
    fn write_token(&mut self, out: &mut String, tok: Token) {
        let start = tok.start as usize;
        let end = tok.end as usize;
        if start >= end {
            return;
        }
        let kind_idx = tok.kind.index();
        let group = self.renderer.merge_groups[kind_idx];
        if group == 0 {
            if self.open_group != 0 && is_hspace(&self.src.as_bytes()[start..end]) {
                if self.ws_start == self.ws_end {
                    self.ws_start = start;
                    self.ws_end = end;

                    return;
                }
                if self.ws_end == start {
                    self.ws_end = end;

                    return;
                }
            }
            self.finish(out);
            self.write_text(out, start, end);

            return;
        }
        if group == self.open_group {
            if self.ws_start < self.ws_end {
                out.push_str(&self.src[self.ws_start..self.ws_end]);
                self.ws_start = 0;
                self.ws_end = 0;
            }
            self.write_text(out, start, end);

            return;
        }
        self.finish(out);
        let (s, e) = self.renderer.tag_ranges[kind_idx];
        out.push_str(&self.renderer.tag_buf[s..e]);
        self.write_text(out, start, end);
        if group == NO_MERGE_GROUP {
            out.push_str("</span>");
        } else {
            self.open_group = group;
        }
    }

    #[inline]
    fn finish(&mut self, out: &mut String) {
        if self.open_group != 0 {
            out.push_str("</span>");
            if self.ws_start < self.ws_end {
                out.push_str(&self.src[self.ws_start..self.ws_end]);
                self.ws_start = 0;
                self.ws_end = 0;
            }
            self.open_group = 0;
        }
    }

    #[inline]
    fn write_text(&mut self, out: &mut String, start: usize, end: usize) {
        let text = &self.src[start..end];
        if self.esc.is_clean(start, end) {
            out.push_str(text);
        } else {
            append_escaped_html(out, text);
            self.esc.advance_past(self.src.as_bytes(), start, end);
        }
    }
}

#[inline]
fn is_hspace(bytes: &[u8]) -> bool {
    !bytes.is_empty() && bytes.iter().all(|&b| b == b' ' || b == b'\t')
}

fn build_open_tags(
    prefix: &str,
    classes: bool,
    theme: Option<&Theme>,
) -> (String, [(usize, usize); KIND_COUNT], [u8; KIND_COUNT]) {
    let mut buf = String::with_capacity(KIND_COUNT * 48);
    let mut ranges = [(0usize, 0usize); KIND_COUNT];
    let mut groups = [0u8; KIND_COUNT];
    for kind in TokenKind::all_semantic() {
        let idx = kind.index();
        let start = buf.len();
        if classes {
            buf.push_str("<span class=\"");
            buf.push_str(prefix);
            buf.push('-');
            buf.push_str(kind.as_str());
            buf.push_str("\">");
            ranges[idx] = (start, buf.len());
            groups[idx] = idx as u8;
            continue;
        }
        let col = theme.map(|t| t.tokens[idx].as_str()).unwrap_or("");
        let style = theme.map(|t| t.styles[idx]).unwrap_or(FontStyle::NONE);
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
        let end = buf.len();
        ranges[idx] = (start, end);
        if style.is_underline() {
            groups[idx] = NO_MERGE_GROUP;
            continue;
        }
        let tag = &buf[start..end];
        let mut grp = idx as u8;
        for prev in 1..idx {
            if groups[prev] != 0 && groups[prev] != NO_MERGE_GROUP {
                let (ps, pe) = ranges[prev];
                if &buf[ps..pe] == tag {
                    grp = groups[prev];
                    break;
                }
            }
        }
        groups[idx] = grp;
    }
    (buf, ranges, groups)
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
