//! Stream [`limn`] syntax tokens into [`ratatui_core`] (re-exported by
//! `ratatui`) [`Text`], [`Line`], and [`Span`] values with zero C dependencies.

pub use limn;

use std::borrow::Cow;

use limn::theme::{Rgb, Theme};
use limn::{KIND_COUNT, Registry, Token, TokenKind};
use ratatui_core::style::{Color, Modifier, Style};
use ratatui_core::text::{Line, Span, Text};

/// Default tab stop width used to expand `'\t'` into spaces for Ratatui.
pub const DEFAULT_TAB_WIDTH: usize = 4;

/// Configuration for [`Renderer`].
#[derive(Copy, Clone, Debug)]
pub struct Options<'a> {
    /// Theme providing foreground, token, and optional background colors.
    pub theme: Option<&'a Theme>,
    /// When `true`, sets `theme.bg` as the returned [`Text`] background style.
    pub background: bool,
    /// Tab stop width for expanding `'\t'` into spaces (Ratatui renders raw
    /// `'\t'` with zero width). Set to `0` to preserve raw `'\t'` bytes.
    pub tab_width: usize,
}

impl Default for Options<'_> {
    fn default() -> Self {
        Self {
            theme: None,
            background: false,
            tab_width: DEFAULT_TAB_WIDTH,
        }
    }
}

/// Converts a [`limn::TokenKind`] and [`Theme`] into a Ratatui [`Style`].
#[must_use]
pub fn token_style(kind: TokenKind, theme: &Theme) -> Style {
    let mut style = Style::new();
    if let Some(Rgb { r, g, b }) = theme.tokens[kind.index()].rgb.or(theme.fg.rgb) {
        style = style.fg(Color::Rgb(r, g, b));
    }
    let font = theme.styles[kind.index()];
    if font.is_bold() {
        style = style.add_modifier(Modifier::BOLD);
    }
    if font.is_italic() {
        style = style.add_modifier(Modifier::ITALIC);
    }
    if font.is_underline() {
        style = style.add_modifier(Modifier::UNDERLINED);
    }

    style
}

/// Reusable Ratatui highlighter with precomputed per-token [`Style`]s.
#[derive(Copy, Clone, Debug)]
pub struct Renderer {
    styles: [Style; KIND_COUNT],
    bg: Option<Color>,
    tab_width: usize,
}

impl Renderer {
    /// Constructs a reusable `Renderer` from `opts`.
    #[must_use]
    pub fn new(opts: Options<'_>) -> Self {
        let mut styles = [Style::new(); KIND_COUNT];
        if let Some(theme) = opts.theme {
            styles[TokenKind::Plain.index()] = token_style(TokenKind::Plain, theme);
            for kind in TokenKind::all_semantic() {
                styles[kind.index()] = token_style(kind, theme);
            }
        } else {
            styles[TokenKind::Comment.index()] = Style::new().add_modifier(Modifier::ITALIC);
        }

        let bg = opts
            .background
            .then_some(opts.theme)
            .flatten()
            .and_then(|t| t.bg.rgb)
            .map(|Rgb { r, g, b }| Color::Rgb(r, g, b));

        Self {
            styles,
            bg,
            tab_width: opts.tab_width,
        }
    }

    /// Tokenizes `src` using `reg` and returns a Ratatui [`Text`].
    /// Spans without `'\t'` (or when `tab_width == 0`) borrow directly from `src`.
    #[must_use]
    pub fn highlight<'a>(&self, reg: &Registry, src: &'a str, lang: &str) -> Text<'a> {
        if src.is_empty() {
            return self.finish(Vec::new());
        }

        let mut lines: Vec<Line<'a>> = Vec::with_capacity(8);
        let mut cur_spans: Vec<Span<'a>> = Vec::new();
        let mut col = 0usize;
        limn::each_token(src, reg.lookup(lang), Some(reg), |tok| {
            self.emit_borrowed(src, tok, &mut lines, &mut cur_spans, &mut col);
        });
        lines.push(Line::from(cur_spans));

        self.finish(lines)
    }

    /// Tokenizes `src` using `reg` and returns an owned [`Text<'static>`]
    /// suitable for widgets that outlive the source buffer.
    #[must_use]
    pub fn highlight_owned(&self, reg: &Registry, src: &str, lang: &str) -> Text<'static> {
        if src.is_empty() {
            return self.finish(Vec::new());
        }

        let mut lines: Vec<Line<'static>> = Vec::with_capacity(8);
        let mut cur_spans: Vec<Span<'static>> = Vec::new();
        let mut col = 0usize;
        limn::each_token(src, reg.lookup(lang), Some(reg), |tok| {
            let style = self.styles[tok.kind.index()];
            for_each_line_segment(tok.text(src), &mut |seg, newline| {
                if !seg.is_empty() {
                    let content = expand_tabs(seg, self.tab_width, &mut col).into_owned();
                    cur_spans.push(Span::styled(content, style));
                }
                if newline {
                    lines.push(Line::from(core::mem::take(&mut cur_spans)));
                    col = 0;
                }
            });
        });
        lines.push(Line::from(cur_spans));

        self.finish(lines)
    }

    /// Renders pre-computed `tokens` for `src` as a Ratatui [`Text`].
    #[must_use]
    pub fn render<'a>(&self, src: &'a str, tokens: &[Token]) -> Text<'a> {
        if src.is_empty() {
            return self.finish(Vec::new());
        }

        let mut lines: Vec<Line<'a>> = Vec::with_capacity(8);
        let mut cur_spans: Vec<Span<'a>> = Vec::new();
        let mut col = 0usize;
        for &tok in tokens {
            self.emit_borrowed(src, tok, &mut lines, &mut cur_spans, &mut col);
        }
        lines.push(Line::from(cur_spans));

        self.finish(lines)
    }

    fn emit_borrowed<'a>(
        &self,
        src: &'a str,
        tok: Token,
        lines: &mut Vec<Line<'a>>,
        cur_spans: &mut Vec<Span<'a>>,
        col: &mut usize,
    ) {
        let style = self.styles[tok.kind.index()];
        for_each_line_segment(tok.text(src), &mut |seg, newline| {
            if !seg.is_empty() {
                let content = expand_tabs(seg, self.tab_width, col);
                cur_spans.push(Span::styled(content, style));
            }
            if newline {
                lines.push(Line::from(core::mem::take(cur_spans)));
                *col = 0;
            }
        });
    }

    fn finish<'a>(&self, lines: Vec<Line<'a>>) -> Text<'a> {
        let text = Text::from(lines);
        match self.bg {
            Some(bg) => text.style(Style::new().bg(bg)),
            None => text,
        }
    }
}

fn for_each_line_segment<'a>(mut rest: &'a str, emit: &mut impl FnMut(&'a str, bool)) {
    loop {
        match rest.find('\n') {
            None => {
                emit(rest.strip_suffix('\r').unwrap_or(rest), false);
                return;
            }
            Some(nl) => {
                emit(rest[..nl].strip_suffix('\r').unwrap_or(&rest[..nl]), true);
                rest = &rest[nl + 1..];
            }
        }
    }
}

fn expand_tabs<'a>(seg: &'a str, tab_width: usize, col: &mut usize) -> Cow<'a, str> {
    if tab_width == 0 || !seg.as_bytes().contains(&b'\t') {
        *col += seg.chars().count();
        return Cow::Borrowed(seg);
    }

    let mut out = String::with_capacity(seg.len() + tab_width);
    for ch in seg.chars() {
        if ch == '\t' {
            let spaces = tab_width - (*col % tab_width);
            for _ in 0..spaces {
                out.push(' ');
            }
            *col += spaces;
        } else {
            out.push(ch);
            *col += 1;
        }
    }

    Cow::Owned(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use limn::{lang, theme};

    #[test]
    fn highlights_rust_tokens_and_colors() {
        let renderer = Renderer::new(Options {
            theme: Some(&theme::TOKYO_NIGHT),
            ..Default::default()
        });
        let src = "fn main() {\n    // greet\n    let x = 42;\n}";
        let text: ratatui::text::Text<'_> = renderer.highlight(lang::all(), src, "rs");

        assert_eq!(text.lines.len(), 4);
        assert_eq!(text.lines[0].spans[0].content, "fn");
        assert_eq!(
            text.lines[0].spans[0].style,
            token_style(TokenKind::Keyword, &theme::TOKYO_NIGHT)
        );

        let comment = text.lines[1]
            .spans
            .iter()
            .find(|s| s.content.contains("greet"))
            .unwrap();
        assert!(comment.style.add_modifier.contains(Modifier::ITALIC));
    }

    #[test]
    fn splits_multiline_tokens_and_strips_crlf() {
        let renderer = Renderer::new(Options {
            theme: Some(&theme::GITHUB_DARK),
            ..Default::default()
        });
        let src = "/* line 1\r\nline 2 */\r\nlet n = 1;";
        let lines = renderer.highlight(lang::all(), src, "js").lines;

        assert_eq!(lines.len(), 3);
        assert_eq!(lines[0].spans[0].content, "/* line 1");
        assert_eq!(lines[1].spans[0].content, "line 2 */");
        assert!(
            lines[1].spans[0]
                .style
                .add_modifier
                .contains(Modifier::ITALIC)
        );
        assert!(!lines[0].spans[0].content.contains('\r'));
    }

    #[test]
    fn supports_background_owned_render_and_empty_input() {
        let renderer = Renderer::new(Options {
            theme: Some(&theme::TOKYO_NIGHT),
            background: true,
            ..Default::default()
        });
        let bg = theme::TOKYO_NIGHT.bg.rgb.unwrap();
        let expected_bg = Some(Color::Rgb(bg.r, bg.g, bg.b));

        assert!(renderer.highlight(lang::all(), "", "rs").lines.is_empty());

        let owned = {
            let buf = String::from("package main\n\tfunc main() {}");
            renderer.highlight_owned(lang::all(), &buf, "go")
        };
        assert_eq!(owned.style.bg, expected_bg);
        assert_eq!(owned.lines[0].spans[0].content, "package");
        let line1: String = owned.lines[1]
            .spans
            .iter()
            .map(|s| s.content.as_ref())
            .collect();
        assert_eq!(line1, "    func main() {}");

        let tokens = limn::tokenize("let a = 1;", lang::all().lookup("rs"), Some(lang::all()));
        let rendered = renderer.render("let a = 1;", &tokens);
        assert_eq!(rendered.style.bg, expected_bg);
        assert_eq!(rendered.lines[0].spans[0].content, "let");
    }

    #[test]
    fn expands_tabs_to_tab_stops_while_borrowing_non_tab_spans() {
        let reg = lang::all();
        let renderer = Renderer::new(Options {
            theme: Some(&theme::TOKYO_NIGHT),
            ..Default::default()
        });
        let src = "import (\n\t\"fmt\"\n\ta\tb\n)";
        let lines = renderer.highlight(reg, src, "go").lines;

        assert!(matches!(lines[0].spans[0].content, Cow::Borrowed("import")));
        let line1: String = lines[1].spans.iter().map(|s| s.content.as_ref()).collect();
        assert_eq!(line1, "    \"fmt\"");
        let line2: String = lines[2].spans.iter().map(|s| s.content.as_ref()).collect();
        assert_eq!(line2, "    a   b");

        let tab2 = Renderer::new(Options {
            theme: Some(&theme::TOKYO_NIGHT),
            tab_width: 2,
            ..Default::default()
        })
        .highlight(reg, "\tx", "go");
        let rendered2: String = tab2.lines[0]
            .spans
            .iter()
            .map(|s| s.content.as_ref())
            .collect();
        assert_eq!(rendered2, "  x");

        let raw = Renderer::new(Options {
            theme: Some(&theme::TOKYO_NIGHT),
            tab_width: 0,
            ..Default::default()
        })
        .highlight(reg, "\tx", "go");
        let rendered_raw: String = raw.lines[0]
            .spans
            .iter()
            .map(|s| s.content.as_ref())
            .collect();
        assert_eq!(rendered_raw, "\tx");
    }
}
