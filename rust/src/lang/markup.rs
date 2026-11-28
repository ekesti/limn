use std::sync::OnceLock;

use crate::cursor::{
    Cursor, emit_comment_with_todo, find_byte, find_bytes, is_digit, is_ident_cont, is_ident_start,
};
use crate::{Emitter, Grammar, TokenKind};

static HTML_GRAM: OnceLock<Grammar> = OnceLock::new();
static XML_GRAM: OnceLock<Grammar> = OnceLock::new();
static CSS_GRAM: OnceLock<Grammar> = OnceLock::new();
static SCSS_GRAM: OnceLock<Grammar> = OnceLock::new();
static VUE_GRAM: OnceLock<Grammar> = OnceLock::new();
static SVELTE_GRAM: OnceLock<Grammar> = OnceLock::new();
static ASTRO_GRAM: OnceLock<Grammar> = OnceLock::new();
static MD_GRAM: OnceLock<Grammar> = OnceLock::new();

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
        Some(super::js::js())
    }
    #[cfg(not(feature = "lang-js"))]
    {
        None
    }
}

fn ts_grammar_opt() -> Option<&'static Grammar> {
    #[cfg(feature = "lang-js")]
    {
        Some(super::js::ts())
    }
    #[cfg(not(feature = "lang-js"))]
    {
        None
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

/// Returns the CSS grammar.
#[must_use]
pub fn css() -> &'static Grammar {
    CSS_GRAM.get_or_init(|| {
        Grammar::new("css", &[], |src, e| {
            scan_stylesheet(src, false, e);
        })
    })
}

/// Returns the SCSS / Sass / Less grammar.
#[must_use]
pub fn scss() -> &'static Grammar {
    SCSS_GRAM.get_or_init(|| {
        Grammar::new("scss", &["sass", "less"], |src, e| {
            scan_stylesheet(src, true, e);
        })
    })
}

fn scan_stylesheet(src: &str, is_scss: bool, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    let mut brace_depth = 0usize;

    while i < n && !e.stopped() {
        let ch = bytes[i];
        if matches!(ch, b' ' | b'\t' | b'\n' | b'\r') {
            i += 1;
        } else if ch == b'/' && i + 1 < n && bytes[i + 1] == b'*' {
            let mut cur = Cursor { src, pos: i + 2 };
            cur.scan_until("*/");
            e.emit(i, cur.pos, TokenKind::Comment);
            i = cur.pos;
        } else if is_scss && ch == b'/' && i + 1 < n && bytes[i + 1] == b'/' {
            let end = match find_byte(&bytes[i + 2..], b'\n') {
                Some(nl) => i + 2 + nl,
                None => n,
            };
            e.emit(i, end, TokenKind::Comment);
            i = end;
        } else if ch == b'"' || ch == b'\'' {
            let mut cur = Cursor { src, pos: i };
            cur.scan_quoted(ch, false, false);
            e.emit(i, cur.pos, TokenKind::String);
            i = cur.pos;
        } else if ch == b'@' {
            let s = i;
            i += 1;
            while i < n && (is_ident_cont(bytes[i]) || bytes[i] == b'-') {
                i += 1;
            }
            e.emit(s, i, TokenKind::Keyword);
        } else if is_scss && ch == b'$' {
            let s = i;
            i += 1;
            while i < n && (is_ident_cont(bytes[i]) || bytes[i] == b'-') {
                i += 1;
            }
            e.emit(s, i, TokenKind::Variable);
        } else if ch == b'#' {
            let s = i;
            i += 1;
            while i < n && (is_ident_cont(bytes[i]) || bytes[i] == b'-') {
                i += 1;
            }
            if brace_depth > 0 && is_hex_color(&bytes[s + 1..i]) {
                e.emit(s, i, TokenKind::Number);
            } else {
                e.emit(s, i, TokenKind::Type);
            }
        } else if ch == b'{' {
            brace_depth += 1;
            e.emit(i, i + 1, TokenKind::Punctuation);
            i += 1;
        } else if ch == b'}' {
            brace_depth = brace_depth.saturating_sub(1);
            e.emit(i, i + 1, TokenKind::Punctuation);
            i += 1;
        } else if matches!(ch, b'(' | b')' | b'[' | b']' | b',' | b';' | b':') {
            e.emit(i, i + 1, TokenKind::Punctuation);
            i += 1;
        } else if is_digit(ch) || (ch == b'.' && i + 1 < n && is_digit(bytes[i + 1])) {
            let s = i;
            if bytes[i] == b'.' {
                i += 1;
            }
            while i < n && (is_digit(bytes[i]) || bytes[i] == b'.') {
                i += 1;
            }
            while i < n && (bytes[i].is_ascii_lowercase() || bytes[i] == b'%') {
                i += 1;
            }
            e.emit(s, i, TokenKind::Number);
        } else if ch == b'!' && bytes[i..].starts_with(b"!important") {
            e.emit(i, i + 10, TokenKind::Keyword);
            i += 10;
        } else if ch == b'.' && i + 1 < n && (is_ident_start(bytes[i + 1]) || bytes[i + 1] == b'-')
        {
            let s = i;
            i += 1;
            while i < n && (is_ident_cont(bytes[i]) || bytes[i] == b'-') {
                i += 1;
            }
            e.emit(s, i, TokenKind::Type);
        } else if is_ident_start(ch) || ch == b'-' {
            let s = i;
            i += 1;
            while i < n && (is_ident_cont(bytes[i]) || bytes[i] == b'-') {
                i += 1;
            }
            if i < n && bytes[i] == b'(' {
                e.emit(s, i, TokenKind::Func);
            } else if brace_depth > 0 && lookahead_css_colon(bytes, i) {
                e.emit(s, i, TokenKind::Property);
            } else {
                let w = &bytes[s..i];
                if matches!(w, b"inherit" | b"initial" | b"unset" | b"none" | b"auto") {
                    e.emit(s, i, TokenKind::Constant);
                }
            }
        } else {
            i += 1;
        }
    }
}

const fn is_hex_color(bytes: &[u8]) -> bool {
    if !matches!(bytes.len(), 3 | 4 | 6 | 8) {
        return false;
    }
    let mut i = 0;
    while i < bytes.len() {
        if !bytes[i].is_ascii_hexdigit() {
            return false;
        }
        i += 1;
    }
    true
}

const fn lookahead_css_colon(bytes: &[u8], mut pos: usize) -> bool {
    while pos < bytes.len() && matches!(bytes[pos], b' ' | b'\t') {
        pos += 1;
    }
    pos < bytes.len() && bytes[pos] == b':' && (pos + 1 >= bytes.len() || bytes[pos + 1] != b':')
}

/// Returns the Markdown grammar (including fenced code block embedding).
#[must_use]
pub fn markdown() -> &'static Grammar {
    MD_GRAM.get_or_init(|| Grammar::new("md", &["markdown"], scan_markdown))
}

fn scan_markdown(src: &str, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut pos = 0;
    while pos < n && !e.stopped() {
        if let Some((fence_char, fence_len, info_start, info_end, line_end)) =
            match_fence_open(bytes, pos)
        {
            e.emit(pos, info_start, TokenKind::Keyword);
            let lang_name = first_word(&src[info_start..info_end]);
            if info_end > info_start {
                e.emit(info_start, info_end, TokenKind::Type);
            }

            let mut body_start = line_end;
            if body_start < n && bytes[body_start] == b'\n' {
                body_start += 1;
            }
            let (body_end, close_start, close_end) =
                find_fence_close(bytes, body_start, fence_char, fence_len);
            if body_end > body_start {
                if !lang_name.is_empty() {
                    e.embed(src, body_start, body_end, lang_name, TokenKind::Plain);
                } else {
                    e.emit(body_start, body_end, TokenKind::Plain);
                }
            }
            if close_end > close_start {
                e.emit(close_start, close_end, TokenKind::Keyword);
                pos = close_end;
            } else {
                pos = n;
            }
            if pos < n && bytes[pos] == b'\n' {
                pos += 1;
            }
            continue;
        }

        let nl = find_byte(&bytes[pos..], b'\n');
        let line_end = match nl {
            Some(idx) => pos + idx,
            None => n,
        };
        scan_markdown_line(src, pos, line_end, e);
        if nl.is_none() {
            break;
        }
        pos = line_end + 1;
    }
}

fn first_word(s: &str) -> &str {
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() && matches!(bytes[i], b' ' | b'\t') {
        i += 1;
    }
    let start = i;
    while i < bytes.len() && !matches!(bytes[i], b' ' | b'\t' | b'\r') {
        i += 1;
    }
    &s[start..i]
}

fn match_fence_open(bytes: &[u8], pos: usize) -> Option<(u8, usize, usize, usize, usize)> {
    let n = bytes.len();
    let mut i = pos;
    while i < n && i < pos + 3 && bytes[i] == b' ' {
        i += 1;
    }
    if i >= n || !matches!(bytes[i], b'`' | b'~') {
        return None;
    }
    let fc = bytes[i];
    let start = i;
    while i < n && bytes[i] == fc {
        i += 1;
    }
    if i - start < 3 {
        return None;
    }
    let le = match find_byte(&bytes[i..], b'\n') {
        Some(nl) => i + nl,
        None => n,
    };
    if fc == b'`' && find_byte(&bytes[i..le], b'`').is_some() {
        return None;
    }
    Some((fc, i - start, i, le, le))
}

fn find_fence_close(
    bytes: &[u8],
    start: usize,
    fence_char: u8,
    min_len: usize,
) -> (usize, usize, usize) {
    let n = bytes.len();
    let mut pos = start;
    while pos < n {
        let le = match find_byte(&bytes[pos..], b'\n') {
            Some(nl) => pos + nl,
            None => n,
        };
        let mut i = pos;
        while i < le && i < pos + 3 && bytes[i] == b' ' {
            i += 1;
        }
        let mut cnt = 0;
        while i + cnt < le && bytes[i + cnt] == fence_char {
            cnt += 1;
        }
        if cnt >= min_len && bytes[i + cnt..le].iter().all(u8::is_ascii_whitespace) {
            return (pos, pos, le);
        }
        if le == n {
            break;
        }
        pos = le + 1;
    }
    (n, n, n)
}

fn scan_markdown_line(src: &str, start: usize, end: usize, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let mut i = start;
    while i < end && i < start + 3 && bytes[i] == b' ' {
        i += 1;
    }
    if i >= end {
        return;
    }

    if bytes[i] == b'#' {
        let mut h = i;
        while h < end && h < i + 6 && bytes[h] == b'#' {
            h += 1;
        }
        if h == end || matches!(bytes[h], b' ' | b'\t') {
            e.emit(i, end, TokenKind::Section);
            return;
        }
    }

    if is_thematic_break(&bytes[i..end]) {
        e.emit(i, end, TokenKind::Comment);
        return;
    }

    if bytes[i] == b'>' {
        e.emit(i, end, TokenKind::Comment);
        return;
    }

    if matches!(bytes[i], b'-' | b'*' | b'+') && i + 1 < end && bytes[i + 1] == b' ' {
        e.emit(i, i + 1, TokenKind::Operator);
        i += 2;
    } else if is_digit(bytes[i]) {
        let mut d = i;
        while d < end && is_digit(bytes[d]) {
            d += 1;
        }
        if d + 1 < end && matches!(bytes[d], b'.' | b')') && bytes[d + 1] == b' ' {
            e.emit(i, d + 1, TokenKind::Operator);
            i = d + 2;
        }
    }

    while i < end && !e.stopped() {
        match bytes[i] {
            b'\\' => {
                if i + 1 < end {
                    e.emit(i, i + 2, TokenKind::Escape);
                    i += 2;
                } else {
                    i += 1;
                }
            }
            b'`' => {
                let mut ticks = 0;
                while i + ticks < end && bytes[i + ticks] == b'`' {
                    ticks += 1;
                }
                let close_seq = &bytes[i..i + ticks];
                if let Some(idx) = find_bytes(&bytes[i + ticks..end], close_seq) {
                    let ce = i + ticks + idx + ticks;
                    e.emit(i, ce, TokenKind::String);
                    i = ce;
                } else {
                    i += ticks;
                }
            }
            b'*' => {
                if i + 1 < end
                    && bytes[i + 1] == b'*'
                    && let Some(idx) = find_bytes(&bytes[i + 2..end], b"**")
                    && idx > 0
                {
                    e.emit(i, i + 2 + idx + 2, TokenKind::Keyword);
                    i += 2 + idx + 2;
                    continue;
                }
                if let Some(idx) = find_byte(&bytes[i + 1..end], b'*')
                    && idx > 0
                {
                    e.emit(i, i + 1 + idx + 1, TokenKind::Type);
                    i += 1 + idx + 1;
                    continue;
                }
                i += 1;
            }
            b'~' => {
                if i + 1 < end
                    && bytes[i + 1] == b'~'
                    && let Some(idx) = find_bytes(&bytes[i + 2..end], b"~~")
                    && idx > 0
                {
                    e.emit(i, i + 2 + idx + 2, TokenKind::Deleted);
                    i += 2 + idx + 2;
                    continue;
                }
                i += 1;
            }
            b'[' => {
                if let Some(rb) = find_byte(&bytes[i + 1..end], b']') {
                    let close_bracket = i + 1 + rb;
                    if close_bracket + 1 < end
                        && bytes[close_bracket + 1] == b'('
                        && let Some(rp) = find_byte(&bytes[close_bracket + 2..end], b')')
                    {
                        e.emit(i, close_bracket + 1, TokenKind::Func);
                        e.emit(close_bracket + 1, close_bracket + 2, TokenKind::Punctuation);
                        e.emit(close_bracket + 2, close_bracket + 2 + rp, TokenKind::String);
                        e.emit(
                            close_bracket + 2 + rp,
                            close_bracket + 2 + rp + 1,
                            TokenKind::Punctuation,
                        );
                        i = close_bracket + 2 + rp + 1;
                        continue;
                    }
                }
                i += 1;
            }
            _ => i += 1,
        }
    }
}

const fn is_thematic_break(line: &[u8]) -> bool {
    if line.len() < 3 {
        return false;
    }
    let ch = line[0];
    if !matches!(ch, b'-' | b'*' | b'_') {
        return false;
    }
    let mut count = 0;
    let mut i = 0;
    while i < line.len() {
        if line[i] == ch {
            count += 1;
        } else if !matches!(line[i], b' ' | b'\t') {
            return false;
        }
        i += 1;
    }
    count >= 3
}
