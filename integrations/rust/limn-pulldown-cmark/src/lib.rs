//! Stream-highlight fenced code blocks in [`pulldown_cmark`] event streams
//! using [`limn`].

pub use limn;

use limn::Registry;
use limn::render::{HtmlOptions, HtmlRenderer, HtmlWrapper};
use pulldown_cmark::{CodeBlockKind, CowStr, Event, Parser, Tag, TagEnd};

/// Reusable highlighter for [`pulldown_cmark`] fenced code blocks.
#[derive(Clone)]
pub struct Highlighter<'a> {
    registry: &'a Registry,
    renderer: HtmlRenderer,
    #[cfg(feature = "detect")]
    auto_detect: bool,
}

impl<'a> Highlighter<'a> {
    /// Constructs a `Highlighter` backed by `registry` and `html` options.
    /// `wrapper` is always set to [`HtmlWrapper::Pre`].
    #[must_use]
    pub fn new(registry: &'a Registry, mut html: HtmlOptions<'_>) -> Self {
        html.wrapper = HtmlWrapper::Pre;
        Self {
            registry,
            renderer: HtmlRenderer::new(html),
            #[cfg(feature = "detect")]
            auto_detect: false,
        }
    }

    /// Enables or disables [`limn::detect_in`] for fenced code blocks without a
    /// language info string.
    #[cfg(feature = "detect")]
    #[must_use]
    pub const fn with_auto_detect(mut self, enabled: bool) -> Self {
        self.auto_detect = enabled;
        self
    }

    /// Wraps any [`pulldown_cmark`] [`Event`] iterator, replacing fenced code
    /// blocks with highlighted `Event::Html` while passing all other events
    /// through unchanged.
    #[must_use]
    pub const fn events<'src, I>(&self, events: I) -> HighlightEvents<'_, I>
    where
        I: Iterator<Item = Event<'src>>,
    {
        HighlightEvents {
            inner: events,
            hl: self,
        }
    }

    /// Parses `markdown` with default [`pulldown_cmark::Parser`] options,
    /// highlights fenced code blocks, and returns rendered HTML.
    #[must_use]
    pub fn render_html(&self, markdown: &str) -> String {
        let mut out = String::with_capacity(markdown.len() * 2);
        pulldown_cmark::html::push_html(&mut out, self.events(Parser::new(markdown)));

        out
    }
}

/// Iterator adapter returned by [`Highlighter::events`].
pub struct HighlightEvents<'hl, I> {
    inner: I,
    hl: &'hl Highlighter<'hl>,
}

impl<'src, I> Iterator for HighlightEvents<'_, I>
where
    I: Iterator<Item = Event<'src>>,
{
    type Item = Event<'src>;

    fn next(&mut self) -> Option<Self::Item> {
        let event = self.inner.next()?;
        let Event::Start(Tag::CodeBlock(CodeBlockKind::Fenced(info))) = event else {
            return Some(event);
        };

        let mut raw = String::new();
        for ev in self.inner.by_ref() {
            match ev {
                Event::Text(text) => raw.push_str(&text),
                Event::End(TagEnd::CodeBlock) => break,
                _ => {}
            }
        }

        let code = raw
            .strip_suffix('\n')
            .map_or(raw.as_str(), |s| s.strip_suffix('\r').unwrap_or(s));
        let parsed = info.split_whitespace().next().unwrap_or("");
        #[cfg(feature = "detect")]
        let lang = if parsed.is_empty() && self.hl.auto_detect {
            limn::detect_in(code, self.hl.registry)
        } else {
            parsed
        };
        #[cfg(not(feature = "detect"))]
        let lang = parsed;

        let mut html = self.hl.renderer.highlight(self.hl.registry, code, lang);
        html.push('\n');

        Some(Event::Html(CowStr::Boxed(html.into_boxed_str())))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use limn::{lang, theme};

    #[test]
    fn highlights_fenced_blocks_with_inline_theme() {
        let hl = Highlighter::new(
            lang::all(),
            HtmlOptions {
                theme: Some(&theme::TOKYO_NIGHT),
                ..Default::default()
            },
        );
        let md = "# Title\n\n```rs\nfn main() { println!(\"hi\"); }\n```\n\nInline `code`.\n";
        let html = hl.render_html(md);

        assert!(html.contains("<h1>Title</h1>"));
        assert!(html.contains("<p>Inline <code>code</code>.</p>"));
        assert!(html.contains("class=\"limn limn-lang-rs\""));
        assert!(html.contains("data-lang=\"rs\""));
        assert!(html.contains(theme::TOKYO_NIGHT.bg.as_str()));
        assert!(html.contains("fn</span>"));
    }

    #[test]
    fn supports_classes_prefix_and_line_numbers() {
        let hl = Highlighter::new(
            lang::all(),
            HtmlOptions {
                classes: true,
                class_prefix: "hl",
                line_numbers: true,
                ..Default::default()
            },
        );
        let md = "```py title=demo.py\na = 1\nb = 2\n```\n";
        let html = hl.render_html(md);

        assert!(html.contains("class=\"hl hl-lang-py hl-numbered\""));
        assert!(html.contains("<span class=\"hl-numbers\" aria-hidden=\"true\">1\n2</span>"));
        assert!(html.contains("<span class=\"hl-num\">1</span>"));
        assert!(!html.contains("style="));
    }

    #[test]
    fn leaves_indented_code_blocks_untouched() {
        let hl = Highlighter::new(
            lang::all(),
            HtmlOptions {
                classes: true,
                ..Default::default()
            },
        );
        let html = hl.render_html("    indented_code()\n");

        assert!(html.contains("<pre><code>indented_code()\n</code></pre>"));
        assert!(!html.contains("class=\"limn"));
    }

    #[cfg(feature = "detect")]
    #[test]
    fn auto_detects_unlabeled_fenced_blocks() {
        let hl = Highlighter::new(
            lang::all(),
            HtmlOptions {
                classes: true,
                ..Default::default()
            },
        )
        .with_auto_detect(true);
        let md = "```\npackage main\n\nimport \"fmt\"\n\nfunc main() { fmt.Println(1) }\n```\n";
        let html = hl.render_html(md);

        assert!(html.contains("data-lang=\"go\""));
        assert!(html.contains("<span class=\"limn-kwd\">package</span>"));
    }
}
