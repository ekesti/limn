use std::sync::OnceLock;

use super::css::{css, scss};
use crate::cursor::{Cursor, emit_comment_with_todo, find_bytes, is_ident_cont};
use crate::{Emitter, Grammar, TokenKind};

static HTML_GRAM: OnceLock<Grammar> = OnceLock::new();
static XML_GRAM: OnceLock<Grammar> = OnceLock::new();
static VUE_GRAM: OnceLock<Grammar> = OnceLock::new();
static SVELTE_GRAM: OnceLock<Grammar> = OnceLock::new();
static ASTRO_GRAM: OnceLock<Grammar> = OnceLock::new();

#[derive(Copy, Clone, Default)]
struct MarkupConfig {
    flags: u8,
}

impl MarkupConfig {
    const HTML_MODE: u8 = 1 << 0;
    const XML_MODE: u8 = 1 << 1;
    const MUSTACHE_JS: u8 = 1 << 2;
    const BRACE_EXPR_JS: u8 = 1 << 3;
    const SVELTE_BLOCKS: u8 = 1 << 4;
    const FRONTMATTER: u8 = 1 << 5;
    const DIRECTIVES: u8 = 1 << 6;

    const fn has(self, flag: u8) -> bool {
        (self.flags & flag) != 0
    }
}

fn js_grammar_opt() -> Option<&'static Grammar> {
    #[cfg(feature = "lang-js")]
    {
        Some(crate::lang::js::js())
    }
    #[cfg(not(feature = "lang-js"))]
    {
        None
    }
}

fn ts_grammar_opt() -> Option<&'static Grammar> {
    #[cfg(feature = "lang-js")]
    {
        Some(crate::lang::js::ts())
    }
    #[cfg(not(feature = "lang-js"))]
    {
        None
    }
}

fn find_closing_tag_fold(bytes: &[u8], start: usize, close_prefix: &[u8]) -> Option<usize> {
    if bytes.len() <= close_prefix.len() {
        return None;
    }
    let limit = bytes.len() - close_prefix.len();
    for i in start..limit {
        if bytes[i] == b'<'
            && bytes[i + 1] == b'/'
            && bytes[i..i + close_prefix.len()].eq_ignore_ascii_case(close_prefix)
        {
            let after = i + close_prefix.len();
            if after < bytes.len() && matches!(bytes[after], b'>' | b' ' | b'\t' | b'\n') {
                return Some(i);
            }
        }
    }
    None
}

const fn is_markup_name_start(c: u8) -> bool {
    c.is_ascii_alphabetic() || c == b'_'
}

const fn is_markup_name_cont(c: u8) -> bool {
    is_markup_name_start(c) || c.is_ascii_digit() || matches!(c, b'-' | b':' | b'.')
}

const fn is_attr_stop(c: u8) -> bool {
    matches!(c, b' ' | b'\t' | b'\n' | b'\r' | b'=' | b'>' | b'/' | b'{')
}

fn is_directive_attr(name: &str) -> bool {
    if name.starts_with("v-")
        || name.starts_with("on:")
        || name.starts_with("bind:")
        || name.starts_with("use:")
        || name.starts_with("class:")
        || name.starts_with("client:")
        || name.starts_with("set:")
        || name.starts_with("is:")
    {
        return true;
    }
    matches!(name.as_bytes().first().copied(), Some(b':' | b'@' | b'#'))
}

fn scan_html_tag(src: &str, pos: usize, cfg: MarkupConfig, e: &mut Emitter<'_>) -> usize {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if pos + 1 >= n {
        return pos + 1;
    }
    let mut cur = Cursor { src, pos };
    let is_close = bytes[pos + 1] == b'/';
    if is_close {
        if pos + 2 >= n || !is_markup_name_start(bytes[pos + 2]) {
            return pos + 1;
        }
        e.emit(pos, pos + 2, TokenKind::Punctuation);
        cur.pos += 2;
    } else {
        if !is_markup_name_start(bytes[pos + 1]) {
            return pos + 1;
        }
        e.emit(pos, pos + 1, TokenKind::Punctuation);
        cur.pos += 1;
    }

    let tag_start = cur.pos;
    while cur.pos < n && is_markup_name_cont(bytes[cur.pos]) {
        cur.pos += 1;
    }
    let tag_name = &src[tag_start..cur.pos];
    if tag_name.as_bytes()[0].is_ascii_uppercase() {
        e.emit(tag_start, cur.pos, TokenKind::Type);
    } else {
        e.emit(tag_start, cur.pos, TokenKind::Keyword);
    }

    let mut lang_attr = "";
    let mut self_closing = false;

    while cur.pos < n {
        cur.skip_whitespace();
        if cur.eof() {
            return cur.pos;
        }
        if cur.has_prefix("/>") {
            e.emit(cur.pos, cur.pos + 2, TokenKind::Punctuation);
            cur.pos += 2;
            self_closing = true;
            break;
        }
        if cur.peek() == b'>' {
            e.emit(cur.pos, cur.pos + 1, TokenKind::Punctuation);
            cur.pos += 1;
            break;
        }
        if cfg.has(MarkupConfig::BRACE_EXPR_JS) && cur.peek() == b'{' {
            let open_pos = cur.pos;
            e.emit(open_pos, open_pos + 1, TokenKind::Punctuation);
            cur.pos += 1;
            let closed = cur.scan_balanced(b'{', b'}', true);
            let expr_end = if closed { cur.pos - 1 } else { cur.pos };
            e.embed_grammar(
                src,
                open_pos + 1,
                expr_end,
                js_grammar_opt(),
                TokenKind::Plain,
            );
            if closed {
                e.emit(expr_end, cur.pos, TokenKind::Punctuation);
            }
            continue;
        }

        let attr_start = cur.pos;
        while cur.pos < n && !is_attr_stop(bytes[cur.pos]) {
            cur.pos += 1;
        }
        if cur.pos == attr_start {
            cur.pos += 1;
            continue;
        }
        let attr_name = &src[attr_start..cur.pos];
        if cfg.has(MarkupConfig::DIRECTIVES) && is_directive_attr(attr_name) {
            e.emit(attr_start, cur.pos, TokenKind::Keyword);
        } else {
            e.emit(attr_start, cur.pos, TokenKind::Property);
        }

        cur.skip_whitespace();
        if cur.peek() != b'=' {
            continue;
        }
        e.emit(cur.pos, cur.pos + 1, TokenKind::Operator);
        cur.pos += 1;
        cur.skip_whitespace();

        match cur.peek() {
            b'"' | b'\'' => {
                let q = cur.peek();
                let vs = cur.pos;
                cur.scan_quoted(q, false, false);
                e.emit(vs, cur.pos, TokenKind::String);
                if attr_name.eq_ignore_ascii_case("lang") && cur.pos - vs >= 2 {
                    lang_attr = src[vs + 1..cur.pos - 1].trim_matches([' ', '\t']);
                }
            }
            b'{' => {
                if cfg.has(MarkupConfig::BRACE_EXPR_JS) || cfg.has(MarkupConfig::DIRECTIVES) {
                    let open_pos = cur.pos;
                    e.emit(open_pos, open_pos + 1, TokenKind::Punctuation);
                    cur.pos += 1;
                    let closed = cur.scan_balanced(b'{', b'}', true);
                    let expr_end = if closed { cur.pos - 1 } else { cur.pos };
                    e.embed_grammar(
                        src,
                        open_pos + 1,
                        expr_end,
                        js_grammar_opt(),
                        TokenKind::Plain,
                    );
                    if closed {
                        e.emit(expr_end, cur.pos, TokenKind::Punctuation);
                    }
                }
            }
            _ => {
                let vs = cur.pos;
                while cur.pos < n && !matches!(bytes[cur.pos], b' ' | b'\t' | b'\n' | b'>') {
                    cur.pos += 1;
                }
                if cur.pos > vs {
                    e.emit(vs, cur.pos, TokenKind::String);
                }
            }
        }
    }

    if cfg.has(MarkupConfig::HTML_MODE) && !is_close && !self_closing {
        let embedded = if tag_name.eq_ignore_ascii_case("script") {
            let sub = if lang_attr.eq_ignore_ascii_case("ts")
                || lang_attr.eq_ignore_ascii_case("typescript")
            {
                ts_grammar_opt()
            } else {
                js_grammar_opt()
            };
            Some((b"</script".as_slice(), sub))
        } else if tag_name.eq_ignore_ascii_case("style") {
            let sub = if lang_attr.eq_ignore_ascii_case("scss")
                || lang_attr.eq_ignore_ascii_case("sass")
                || lang_attr.eq_ignore_ascii_case("less")
            {
                scss()
            } else {
                css()
            };
            Some((b"</style".as_slice(), Some(sub)))
        } else {
            None
        };

        if let Some((close_tag, sub)) = embedded {
            let body_start = cur.pos;
            if let Some(close_start) = find_closing_tag_fold(bytes, body_start, close_tag) {
                e.embed_grammar(src, body_start, close_start, sub, TokenKind::Plain);
                return close_start;
            }
            e.embed_grammar(src, body_start, n, sub, TokenKind::Plain);
            return n;
        }
    }

    cur.pos
}

fn scan_markup(src: &str, cfg: MarkupConfig, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = 0;

    if cfg.has(MarkupConfig::FRONTMATTER)
        && bytes.starts_with(b"---")
        && (n == 3 || matches!(bytes[3], b'\n' | b'\r'))
    {
        e.emit(0, 3, TokenKind::Section);
        let mut body_start = 3;
        if body_start < n && bytes[body_start] == b'\r' {
            body_start += 1;
        }
        if body_start < n && bytes[body_start] == b'\n' {
            body_start += 1;
        }
        if let Some(close_idx) = find_bytes(&bytes[body_start..], b"\n---") {
            let body_end = body_start + close_idx + 1;
            e.embed_grammar(
                src,
                body_start,
                body_end,
                ts_grammar_opt(),
                TokenKind::Plain,
            );
            e.emit(body_end, body_end + 3, TokenKind::Section);
            i = body_end + 3;
        } else {
            e.embed_grammar(src, body_start, n, ts_grammar_opt(), TokenKind::Plain);
            return;
        }
    }

    while i < n && !e.stopped() {
        let ch = bytes[i];
        if cfg.has(MarkupConfig::MUSTACHE_JS) && ch == b'{' && i + 1 < n && bytes[i + 1] == b'{' {
            if let Some(close_idx) = find_bytes(&bytes[i + 2..], b"}}") {
                e.emit(i, i + 2, TokenKind::Punctuation);
                let expr_start = i + 2;
                let expr_end = expr_start + close_idx;
                e.embed_grammar(
                    src,
                    expr_start,
                    expr_end,
                    js_grammar_opt(),
                    TokenKind::Plain,
                );
                e.emit(expr_end, expr_end + 2, TokenKind::Punctuation);
                i = expr_end + 2;
                continue;
            }
            i += 2;
        } else if cfg.has(MarkupConfig::BRACE_EXPR_JS) && ch == b'{' {
            let mut cur = Cursor { src, pos: i + 1 };
            let closed = cur.scan_balanced(b'{', b'}', true);
            let expr_end = if closed { cur.pos - 1 } else { cur.pos };
            if cfg.has(MarkupConfig::SVELTE_BLOCKS)
                && i + 1 < expr_end
                && matches!(bytes[i + 1], b'#' | b':' | b'/' | b'@')
            {
                e.emit(i, i + 1, TokenKind::Punctuation);
                let kw_start = i + 1;
                let mut kw_end = kw_start + 1;
                while kw_end < expr_end && is_ident_cont(bytes[kw_end]) {
                    kw_end += 1;
                }
                e.emit(kw_start, kw_end, TokenKind::Keyword);
                e.embed_grammar(src, kw_end, expr_end, js_grammar_opt(), TokenKind::Plain);
                if closed {
                    e.emit(expr_end, cur.pos, TokenKind::Punctuation);
                }
            } else {
                e.emit(i, i + 1, TokenKind::Punctuation);
                e.embed_grammar(src, i + 1, expr_end, js_grammar_opt(), TokenKind::Plain);
                if closed {
                    e.emit(expr_end, cur.pos, TokenKind::Punctuation);
                }
            }
            i = cur.pos;
        } else if ch == b'&' {
            let mut end = i + 1;
            while end < n && end < i + 12 && (is_ident_cont(bytes[end]) || bytes[end] == b'#') {
                end += 1;
            }
            if end > i + 1 && end < n && bytes[end] == b';' {
                e.emit(i, end + 1, TokenKind::Escape);
                i = end + 1;
            } else {
                i += 1;
            }
        } else if ch == b'<' {
            let rest = &bytes[i..];
            if rest.starts_with(b"<!--") {
                let end = match find_bytes(&bytes[i + 4..], b"-->") {
                    Some(idx) => i + 4 + idx + 3,
                    None => n,
                };
                emit_comment_with_todo(src, i, end, e);
                i = end;
                continue;
            }
            if cfg.has(MarkupConfig::XML_MODE) && rest.starts_with(b"<![CDATA[") {
                e.emit(i, i + 9, TokenKind::Keyword);
                if let Some(idx) = find_bytes(&bytes[i + 9..], b"]]>") {
                    e.emit(i + 9 + idx, i + 9 + idx + 3, TokenKind::Keyword);
                    i = i + 9 + idx + 3;
                } else {
                    i = n;
                }
                continue;
            }
            if rest.starts_with(b"<!") || rest.starts_with(b"<?") {
                let mut end = i + 2;
                while end < n && bytes[end] != b'>' {
                    end += 1;
                }
                if end < n {
                    end += 1;
                }
                e.emit(i, end, TokenKind::Section);
                i = end;
                continue;
            }
            i = scan_html_tag(src, i, cfg, e);
        } else {
            i += 1;
        }
    }
}

/// Returns the HTML grammar.
#[must_use]
pub fn html() -> &'static Grammar {
    HTML_GRAM.get_or_init(|| {
        Grammar::new("html", &["htm"], |src, e| {
            scan_markup(
                src,
                MarkupConfig {
                    flags: MarkupConfig::HTML_MODE,
                },
                e,
            );
        })
    })
}

/// Returns the XML / SVG grammar.
#[must_use]
pub fn xml() -> &'static Grammar {
    XML_GRAM.get_or_init(|| {
        Grammar::new("xml", &["svg", "plist"], |src, e| {
            scan_markup(
                src,
                MarkupConfig {
                    flags: MarkupConfig::XML_MODE,
                },
                e,
            );
        })
    })
}

/// Returns the Vue Single File Component grammar.
#[must_use]
pub fn vue() -> &'static Grammar {
    VUE_GRAM.get_or_init(|| {
        Grammar::new("vue", &[], |src, e| {
            scan_markup(
                src,
                MarkupConfig {
                    flags: MarkupConfig::HTML_MODE
                        | MarkupConfig::MUSTACHE_JS
                        | MarkupConfig::DIRECTIVES,
                },
                e,
            );
        })
    })
}

/// Returns the Svelte component grammar.
#[must_use]
pub fn svelte() -> &'static Grammar {
    SVELTE_GRAM.get_or_init(|| {
        Grammar::new("svelte", &[], |src, e| {
            scan_markup(
                src,
                MarkupConfig {
                    flags: MarkupConfig::HTML_MODE
                        | MarkupConfig::BRACE_EXPR_JS
                        | MarkupConfig::SVELTE_BLOCKS
                        | MarkupConfig::DIRECTIVES,
                },
                e,
            );
        })
    })
}

/// Returns the Astro component grammar.
#[must_use]
pub fn astro() -> &'static Grammar {
    ASTRO_GRAM.get_or_init(|| {
        Grammar::new("astro", &[], |src, e| {
            scan_markup(
                src,
                MarkupConfig {
                    flags: MarkupConfig::HTML_MODE
                        | MarkupConfig::BRACE_EXPR_JS
                        | MarkupConfig::FRONTMATTER
                        | MarkupConfig::DIRECTIVES,
                },
                e,
            );
        })
    })
}
