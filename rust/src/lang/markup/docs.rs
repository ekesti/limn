use std::sync::OnceLock;

use crate::cursor::{
    Cursor, emit_comment_with_todo, find_byte, has_call_paren, is_digit, is_ident_cont,
    is_ident_start, scan_escape, scan_number,
};
use crate::{Emitter, Grammar, TokenKind, WordGroup, WordTable};

static TEX_GRAM: OnceLock<Grammar> = OnceLock::new();
static TYPST_GRAM: OnceLock<Grammar> = OnceLock::new();
static MERMAID_GRAM: OnceLock<Grammar> = OnceLock::new();

const MERMAID_ARROWS: &[&str] = &[
    "-.->", "<-->", "-->>", "o--o", "x--x", "-->", "==>", "---", "->>", "--x", "-x", "--o", "-o",
    ":::", "->",
];

const TYPST_UNITS: &[&str] = &["pt", "mm", "cm", "in", "em", "fr", "deg", "rad"];

const fn is_hyphen_ident_cont(c: u8) -> bool {
    is_ident_cont(c) || c == b'-'
}

fn next_rune_end(src: &str, pos: usize) -> usize {
    let bytes = src.as_bytes();
    if pos >= bytes.len() {
        return bytes.len();
    }
    if bytes[pos] < 0x80 {
        return pos + 1;
    }
    let ch_len = src[pos..].chars().next().map(char::len_utf8).unwrap_or(1);
    pos + ch_len
}

fn emit_comment_eol(src: &str, pos: usize, e: &mut Emitter<'_>) -> usize {
    let bytes = src.as_bytes();
    let end = match find_byte(&bytes[pos..], b'\n') {
        Some(nl) => pos + nl,
        None => bytes.len(),
    };
    emit_comment_with_todo(src, pos, end, e);
    end
}

fn scan_quoted_escaped(
    src: &str,
    pos: usize,
    quote: u8,
    multiline: bool,
    e: &mut Emitter<'_>,
) -> usize {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = pos + 1;
    let mut seg = pos;
    while i < n {
        let ch = bytes[i];
        if ch == quote {
            i += 1;
            e.emit(seg, i, TokenKind::String);
            return i;
        }
        if !multiline && ch == b'\n' {
            if i > seg {
                e.emit(seg, i, TokenKind::String);
            }
            return i;
        }
        if ch == b'\\' {
            if i > seg {
                e.emit(seg, i, TokenKind::String);
            }
            let esc_end = scan_escape(src, i);
            e.emit(i, esc_end, TokenKind::Escape);
            i = esc_end;
            seg = i;
            continue;
        }
        i += 1;
    }
    if n > seg {
        e.emit(seg, n, TokenKind::String);
    }
    n
}

fn scan_tex_digits(bytes: &[u8], pos: usize) -> usize {
    let n = bytes.len();
    let mut i = pos;
    while i < n && is_digit(bytes[i]) {
        i += 1;
    }
    if i + 1 < n && bytes[i] == b'.' && is_digit(bytes[i + 1]) {
        i += 1;
        while i < n && is_digit(bytes[i]) {
            i += 1;
        }
    }
    i
}

fn scan_tex_math(src: &str, pos: usize, inline: bool, e: &mut Emitter<'_>) -> usize {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = pos;
    while i < n && !e.stopped() {
        let ch = bytes[i];
        if inline && matches!(ch, b'\n' | b'$') {
            return i;
        }
        if !inline && ch == b'$' && i + 1 < n && bytes[i + 1] == b'$' {
            return i;
        }
        match ch {
            b'%' => i = emit_comment_eol(src, i, e),
            b'\\' => {
                if i + 1 < n && bytes[i + 1].is_ascii_alphabetic() {
                    let mut end = i + 2;
                    while end < n && bytes[end].is_ascii_alphabetic() {
                        end += 1;
                    }
                    e.emit(i, end, TokenKind::Func);
                    i = end;
                } else if i + 1 < n {
                    let end = next_rune_end(src, i + 1);
                    e.emit(i, end, TokenKind::Escape);
                    i = end;
                } else {
                    i += 1;
                }
            }
            c if is_digit(c) => {
                let end = scan_tex_digits(bytes, i);
                e.emit(i, end, TokenKind::Number);
                i = end;
            }
            b'{' | b'}' | b'[' | b']' | b'(' | b')' => {
                e.emit(i, i + 1, TokenKind::Punctuation);
                i += 1;
            }
            b'^' | b'_' | b'+' | b'-' | b'=' | b'<' | b'>' | b'*' | b'/' | b'&' | b'|' | b'!' => {
                e.emit(i, i + 1, TokenKind::Operator);
                i += 1;
            }
            _ => i += 1,
        }
    }
    i
}

fn scan_tex(src: &str, words: &WordTable, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    while i < n && !e.stopped() {
        let ch = bytes[i];
        match ch {
            b'%' => i = emit_comment_eol(src, i, e),
            b'\\' => {
                if i + 1 < n && bytes[i + 1].is_ascii_alphabetic() {
                    let mut end = i + 2;
                    while end < n && bytes[end].is_ascii_alphabetic() {
                        end += 1;
                    }
                    let kind = match words.lookup(&src[i + 1..end]) {
                        TokenKind::Plain => TokenKind::Func,
                        k => k,
                    };
                    e.emit(i, end, kind);
                    i = end;
                } else if i + 1 < n {
                    let end = next_rune_end(src, i + 1);
                    e.emit(i, end, TokenKind::Escape);
                    i = end;
                } else {
                    i += 1;
                }
            }
            b'$' => {
                if i + 1 < n && bytes[i + 1] == b'$' {
                    e.emit(i, i + 2, TokenKind::Keyword);
                    i = scan_tex_math(src, i + 2, false, e);
                    if i + 1 < n && bytes[i] == b'$' && bytes[i + 1] == b'$' {
                        e.emit(i, i + 2, TokenKind::Keyword);
                        i += 2;
                    }
                } else {
                    e.emit(i, i + 1, TokenKind::Keyword);
                    i = scan_tex_math(src, i + 1, true, e);
                    if i < n && bytes[i] == b'$' {
                        e.emit(i, i + 1, TokenKind::Keyword);
                        i += 1;
                    }
                }
            }
            b'{' | b'}' | b'[' | b']' | b'(' | b')' => {
                e.emit(i, i + 1, TokenKind::Punctuation);
                i += 1;
            }
            b'&' => {
                e.emit(i, i + 1, TokenKind::Operator);
                i += 1;
            }
            c if is_digit(c) && (i == 0 || !is_ident_cont(bytes[i - 1])) => {
                let end = scan_tex_digits(bytes, i);
                e.emit(i, end, TokenKind::Number);
                i = end;
            }
            _ => i += 1,
        }
    }
}

fn scan_typst_math(src: &str, pos: usize, e: &mut Emitter<'_>) -> usize {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = pos;
    while i < n && !e.stopped() && bytes[i] != b'$' {
        let ch = bytes[i];
        if ch == b'/' && i + 1 < n && bytes[i + 1] == b'/' {
            i = emit_comment_eol(src, i, e);
        } else if ch == b'"' {
            i = scan_quoted_escaped(src, i, b'"', true, e);
        } else if is_digit(ch) {
            let end = scan_number(src, i);
            e.emit(i, end, TokenKind::Number);
            i = end;
        } else if is_ident_start(ch) {
            let mut end = i + 1;
            while end < n && is_hyphen_ident_cont(bytes[end]) {
                end += 1;
            }
            let kind = if has_call_paren(src, end) {
                TokenKind::Func
            } else {
                TokenKind::Variable
            };
            e.emit(i, end, kind);
            i = end;
        } else if matches!(
            ch,
            b'^' | b'_' | b'+' | b'-' | b'=' | b'<' | b'>' | b'*' | b'/' | b'&' | b'|' | b'!'
        ) {
            e.emit(i, i + 1, TokenKind::Operator);
            i += 1;
        } else if matches!(ch, b'(' | b')' | b'[' | b']' | b'{' | b'}' | b',' | b';') {
            e.emit(i, i + 1, TokenKind::Punctuation);
            i += 1;
        } else {
            i += 1;
        }
    }
    i
}

const TYPST_MARKUP: u8 = 0;
const TYPST_CODE: u8 = 1;

fn scan_typst(src: &str, words: &WordTable, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    let mut line_start = true;
    let mut stack = [TYPST_MARKUP; 32];
    let mut sp: usize = 0;
    let mut stmt_code = false;
    let mut after_hash = false;
    while i < n && !e.stopped() {
        let ch = bytes[i];
        if ch == b'\n' {
            line_start = true;
            if sp == 0 {
                stmt_code = false;
            }
            after_hash = false;
            i += 1;
            continue;
        }
        if matches!(ch, b' ' | b'\t' | b'\r') {
            after_hash = false;
            i += 1;
            continue;
        }
        if line_start && ch == b'=' {
            let mut j = i + 1;
            while j < n && bytes[j] == b'=' {
                j += 1;
            }
            if j < n && matches!(bytes[j], b' ' | b'\t') {
                let end = match find_byte(&bytes[j..], b'\n') {
                    Some(nl) => j + nl,
                    None => n,
                };
                e.emit(i, end, TokenKind::Section);
                i = end;
                line_start = false;
                after_hash = false;
                continue;
            }
        }
        let in_code = stack[sp] == TYPST_CODE || (sp == 0 && stmt_code);
        if ch == b'/' && i + 1 < n && bytes[i + 1] == b'/' {
            i = emit_comment_eol(src, i, e);
            line_start = false;
            after_hash = false;
        } else if ch == b'/' && i + 1 < n && bytes[i + 1] == b'*' {
            let mut cur = Cursor { src, pos: i + 2 };
            cur.scan_nested_comment("/*", "*/");
            emit_comment_with_todo(src, i, cur.pos, e);
            i = cur.pos;
            line_start = i > 0 && bytes[i - 1] == b'\n';
            after_hash = false;
        } else if ch == b'`' && i + 2 < n && bytes[i + 1] == b'`' && bytes[i + 2] == b'`' {
            let mut cur = Cursor { src, pos: i + 3 };
            cur.scan_until("```");
            e.emit(i, cur.pos, TokenKind::String);
            i = cur.pos;
            line_start = i > 0 && bytes[i - 1] == b'\n';
            after_hash = false;
        } else if ch == b'`' {
            let mut cur = Cursor { src, pos: i + 1 };
            cur.scan_until_byte(b'`');
            e.emit(i, cur.pos, TokenKind::String);
            i = cur.pos;
            line_start = i > 0 && bytes[i - 1] == b'\n';
            after_hash = false;
        } else if ch == b'"' {
            i = scan_quoted_escaped(src, i, b'"', true, e);
            line_start = i > 0 && bytes[i - 1] == b'\n';
            after_hash = false;
        } else if ch == b'$' {
            e.emit(i, i + 1, TokenKind::Keyword);
            i = scan_typst_math(src, i + 1, e);
            if i < n && bytes[i] == b'$' {
                e.emit(i, i + 1, TokenKind::Keyword);
                i += 1;
            }
            line_start = i > 0 && bytes[i - 1] == b'\n';
            after_hash = false;
        } else if ch == b'@' && i + 1 < n && is_ident_start(bytes[i + 1]) {
            let mut end = i + 2;
            while end < n && is_hyphen_ident_cont(bytes[end]) {
                end += 1;
            }
            e.emit(i, end, TokenKind::Variable);
            i = end;
            line_start = false;
            after_hash = false;
        } else if ch == b'#' {
            if i + 1 < n && is_ident_start(bytes[i + 1]) {
                let mut end = i + 2;
                while end < n && is_hyphen_ident_cont(bytes[end]) {
                    end += 1;
                }
                let kind = match words.lookup(&src[i + 1..end]) {
                    TokenKind::Plain => {
                        after_hash = true;
                        TokenKind::Func
                    }
                    TokenKind::Keyword => {
                        stmt_code = true;
                        after_hash = false;
                        TokenKind::Keyword
                    }
                    k => {
                        after_hash = false;
                        k
                    }
                };
                e.emit(i, end, kind);
                i = end;
            } else {
                e.emit(i, i + 1, TokenKind::Keyword);
                i += 1;
                after_hash = true;
            }
            line_start = false;
        } else if matches!(ch, b'(' | b'{') {
            if in_code || after_hash {
                e.emit(i, i + 1, TokenKind::Punctuation);
                if sp + 1 < stack.len() {
                    sp += 1;
                    stack[sp] = TYPST_CODE;
                }
            } else if sp + 1 < stack.len() {
                sp += 1;
                stack[sp] = TYPST_MARKUP;
            }
            after_hash = false;
            i += 1;
            line_start = false;
        } else if ch == b'[' {
            if in_code || after_hash {
                e.emit(i, i + 1, TokenKind::Punctuation);
            }
            if sp + 1 < stack.len() {
                sp += 1;
                stack[sp] = TYPST_MARKUP;
            }
            after_hash = false;
            i += 1;
            line_start = false;
        } else if matches!(ch, b')' | b'}' | b']') {
            let mut was_code = false;
            if sp > 0 {
                was_code = stack[sp] == TYPST_CODE;
                sp -= 1;
            }
            if was_code || stack[sp] == TYPST_CODE || (sp == 0 && stmt_code) {
                e.emit(i, i + 1, TokenKind::Punctuation);
            }
            after_hash = false;
            i += 1;
            line_start = false;
        } else if ch == b';' {
            if in_code {
                e.emit(i, i + 1, TokenKind::Punctuation);
            }
            if sp == 0 {
                stmt_code = false;
            }
            after_hash = false;
            i += 1;
            line_start = false;
        } else if is_ident_start(ch) && (i == 0 || !is_hyphen_ident_cont(bytes[i - 1])) {
            let mut end = i + 1;
            while end < n && is_hyphen_ident_cont(bytes[end]) {
                end += 1;
            }
            if in_code {
                let mut kind = words.lookup(&src[i..end]);
                if kind == TokenKind::Plain && has_call_paren(src, end) {
                    kind = TokenKind::Func;
                }
                if kind != TokenKind::Plain {
                    e.emit(i, end, kind);
                }
            }
            after_hash = false;
            i = end;
            line_start = false;
        } else if is_digit(ch) && (i == 0 || !is_hyphen_ident_cont(bytes[i - 1])) {
            let mut end = scan_number(src, i);
            if end < n && bytes[end] == b'%' {
                end += 1;
            } else {
                for &u in TYPST_UNITS {
                    if bytes[end..].starts_with(u.as_bytes())
                        && (end + u.len() >= n || !is_hyphen_ident_cont(bytes[end + u.len()]))
                    {
                        end += u.len();
                        break;
                    }
                }
            }
            if in_code {
                e.emit(i, end, TokenKind::Number);
            }
            after_hash = false;
            i = end;
            line_start = false;
        } else if matches!(ch, b'.' | b',' | b':') {
            if in_code {
                e.emit(i, i + 1, TokenKind::Punctuation);
            }
            after_hash = false;
            i += 1;
            line_start = false;
        } else if matches!(
            ch,
            b'+' | b'-' | b'*' | b'/' | b'=' | b'<' | b'>' | b'!' | b'&' | b'|'
        ) {
            if in_code {
                e.emit(i, i + 1, TokenKind::Operator);
            }
            after_hash = false;
            i += 1;
            line_start = false;
        } else {
            after_hash = false;
            i += 1;
            line_start = false;
        }
    }
}

fn match_mermaid_arrow(bytes: &[u8]) -> Option<&'static str> {
    MERMAID_ARROWS
        .iter()
        .copied()
        .find(|arrow| bytes.starts_with(arrow.as_bytes()))
}

fn scan_mermaid(src: &str, headers: &WordTable, keywords: &WordTable, e: &mut Emitter<'_>) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = 0;
    let mut line_start = true;
    let mut label_depth: usize = 0;
    while i < n && !e.stopped() {
        let ch = bytes[i];
        if ch == b'\n' {
            line_start = true;
            label_depth = 0;
            i += 1;
            continue;
        }
        if matches!(ch, b' ' | b'\t' | b'\r') {
            i += 1;
            continue;
        }
        if ch == b'%' && i + 1 < n && bytes[i + 1] == b'%' {
            i = emit_comment_eol(src, i, e);
        } else if ch == b'"' || ch == b'\'' {
            i = scan_quoted_escaped(src, i, ch, false, e);
        } else if ch == b'|' {
            let line_end = match find_byte(&bytes[i + 1..], b'\n') {
                Some(nl) => i + 1 + nl,
                None => n,
            };
            if let Some(close_idx) = find_byte(&bytes[i + 1..line_end], b'|') {
                let end = i + 1 + close_idx + 1;
                e.emit(i, end, TokenKind::String);
                i = end;
            } else if i + 1 < line_end {
                e.emit(i, line_end, TokenKind::String);
                i = line_end;
            } else {
                i += 1;
            }
        } else if matches!(ch, b'-' | b'<' | b'=' | b'o' | b'x' | b':')
            && let Some(arrow) = match_mermaid_arrow(&bytes[i..])
        {
            e.emit(i, i + arrow.len(), TokenKind::Operator);
            i += arrow.len();
        } else if is_ident_start(ch) {
            let mut end = i + 1;
            while end < n && is_hyphen_ident_cont(bytes[end]) {
                end += 1;
            }
            let w = &src[i..end];
            if line_start && label_depth == 0 {
                let kind = headers.lookup(w);
                if kind != TokenKind::Plain {
                    e.emit(i, end, kind);
                    i = end;
                    line_start = false;
                    continue;
                }
            }
            if label_depth == 0 {
                let kind = keywords.lookup(w);
                if kind != TokenKind::Plain {
                    e.emit(i, end, kind);
                }
            }
            i = end;
        } else if is_digit(ch) {
            let end = scan_number(src, i);
            e.emit(i, end, TokenKind::Number);
            i = end;
        } else if matches!(ch, b'{' | b'(' | b'[') {
            e.emit(i, i + 1, TokenKind::Punctuation);
            label_depth += 1;
            i += 1;
        } else if matches!(ch, b'}' | b')' | b']') {
            e.emit(i, i + 1, TokenKind::Punctuation);
            label_depth = label_depth.saturating_sub(1);
            i += 1;
        } else if matches!(ch, b'.' | b',' | b';' | b':') {
            e.emit(i, i + 1, TokenKind::Punctuation);
            i += 1;
        } else if matches!(ch, b'=' | b'+' | b'-' | b'*' | b'/' | b'<' | b'>') {
            e.emit(i, i + 1, TokenKind::Operator);
            i += 1;
        } else {
            i += 1;
        }
        line_start = false;
    }
}

/// Returns the TeX / LaTeX grammar.
#[must_use]
pub fn tex() -> &'static Grammar {
    TEX_GRAM.get_or_init(|| {
        let words = WordTable::new(
            false,
            &[
                WordGroup {
                    kind: TokenKind::Section,
                    words: "part chapter section subsection subsubsection paragraph subparagraph title",
                },
                WordGroup {
                    kind: TokenKind::Keyword,
                    words: "documentclass documentstyle usepackage begin end newcommand renewcommand providecommand def let input include if else fi item label ref eqref pageref cite footnote caption author date maketitle",
                },
            ],
        );
        Grammar::new("tex", &["latex"], move |src, e| scan_tex(src, &words, e))
    })
}

/// Returns the Typst markup grammar.
#[must_use]
pub fn typst() -> &'static Grammar {
    TYPST_GRAM.get_or_init(|| {
        let words = WordTable::new(
            false,
            &[
                WordGroup {
                    kind: TokenKind::Keyword,
                    words: "let set show import include if else for in while break continue return and or not as context",
                },
                WordGroup {
                    kind: TokenKind::Constant,
                    words: "true false none auto",
                },
            ],
        );
        Grammar::new("typst", &["typ"], move |src, e| scan_typst(src, &words, e))
    })
}

/// Returns the Mermaid diagram grammar.
#[must_use]
pub fn mermaid() -> &'static Grammar {
    MERMAID_GRAM.get_or_init(|| {
        let headers = WordTable::new(
            false,
            &[WordGroup {
                kind: TokenKind::Section,
                words: "graph flowchart sequenceDiagram classDiagram stateDiagram stateDiagram-v2 erDiagram gantt pie gitGraph journey mindmap timeline quadrantChart xychart-beta block-beta sankey-beta C4Context C4Container C4Component",
            }],
        );
        let keywords = WordTable::new(
            false,
            &[WordGroup {
                kind: TokenKind::Keyword,
                words: "subgraph end direction participant actor activate deactivate note loop alt else opt par and critical break rect state class style classDef linkStyle click title section dateFormat axisFormat accTitle accDescr TB TD BT RL LR over left right of as",
            }],
        );
        Grammar::new("mermaid", &["mmd"], move |src, e| {
            scan_mermaid(src, &headers, &keywords, e);
        })
    })
}
