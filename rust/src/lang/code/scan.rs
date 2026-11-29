use super::{CodeSpec, Interpolation, SpecTables, try_prefix_ident};
use crate::cursor::{
    Cursor, emit_comment_with_todo, find_byte, has_call_paren, is_digit, scan_escape, scan_number,
};
use crate::lang::shared::{STR_ESCAPES, STR_MULTILINE, STR_RAW, scan_string_delim};
use crate::{Emitter, TokenKind, WordTable};

#[derive(Copy, Clone, PartialEq, Eq)]
enum CodeMode {
    Root,
    AfterDot,
    TypeExpect,
    InterpExpr,
    InterpNested,
    InterpStr {
        quote: u8,
        triple: bool,
        multiline: bool,
    },
}

pub fn scan_code<S: CodeSpec>(
    src: &str,
    words: &WordTable,
    type_after: Option<&WordTable>,
    e: &mut Emitter<'_>,
) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if n == 0 {
        return;
    }

    let mut stack = [CodeMode::Root; 32];
    let mut sp = 0usize;
    let mut mode = CodeMode::Root;
    let mut i = 0usize;
    let mut line_start = true;

    while i < n && !e.stopped() {
        match mode {
            CodeMode::AfterDot => {
                let mut j = i;
                let mut ls = line_start;
                while j < n && matches!(bytes[j], b' ' | b'\t' | b'\n' | b'\r') {
                    ls = bytes[j] == b'\n';
                    j += 1;
                }
                i = j;
                line_start = ls;
                if i < n && SpecTables::<S>::IDENT_START[bytes[i] as usize] {
                    let start = i;
                    i += 1;
                    while i < n && SpecTables::<S>::IDENT_CONT[bytes[i] as usize] {
                        i += 1;
                    }
                    if has_call_paren(src, i) {
                        e.emit(start, i, TokenKind::Func);
                    }
                    line_start = false;
                }
                if sp > 0 {
                    sp -= 1;
                    mode = stack[sp];
                } else {
                    mode = CodeMode::Root;
                }
            }
            CodeMode::TypeExpect => {
                if !(SpecTables::<S>::HAS_TYPE_AFTER_KEYWORDS || S::TYPE_AFTER_ARROW) {
                    mode = CodeMode::Root;
                    continue;
                }
                let mut j = i;
                let mut ls = line_start;
                while j < n && matches!(bytes[j], b' ' | b'\t' | b'\n' | b'\r') {
                    ls = bytes[j] == b'\n';
                    j += 1;
                }
                i = j;
                line_start = ls;
                if i < n && SpecTables::<S>::IDENT_START[bytes[i] as usize] {
                    let start = i;
                    i += 1;
                    while i < n && SpecTables::<S>::IDENT_CONT[bytes[i] as usize] {
                        i += 1;
                    }
                    let out = match words.lookup(&src[start..i]) {
                        TokenKind::Keyword => TokenKind::Keyword,
                        TokenKind::Constant => TokenKind::Constant,
                        _ => TokenKind::Type,
                    };
                    e.emit(start, i, out);
                    line_start = false;
                }
                if sp > 0 {
                    sp -= 1;
                    mode = stack[sp];
                } else {
                    mode = CodeMode::Root;
                }
            }
            CodeMode::InterpStr {
                quote,
                triple,
                multiline,
            } => {
                let Some((interp_kind, _)) = S::INTERPOLATION else {
                    mode = CodeMode::Root;
                    continue;
                };
                let ch = bytes[i];
                if triple
                    && i + 2 < n
                    && ch == quote
                    && bytes[i + 1] == quote
                    && bytes[i + 2] == quote
                {
                    e.emit(i, i + 3, TokenKind::String);
                    i += 3;
                    line_start = false;
                    if sp > 0 {
                        sp -= 1;
                        mode = stack[sp];
                    }
                    continue;
                }
                if !triple && ch == quote {
                    e.emit(i, i + 1, TokenKind::String);
                    i += 1;
                    line_start = false;
                    if sp > 0 {
                        sp -= 1;
                        mode = stack[sp];
                    }
                    continue;
                }
                if !multiline && ch == b'\n' {
                    i += 1;
                    line_start = true;
                    if sp > 0 {
                        sp -= 1;
                        mode = stack[sp];
                    }
                    continue;
                }
                let matched_interp = match interp_kind {
                    Interpolation::DollarBrace => ch == b'$' && i + 1 < n && bytes[i + 1] == b'{',
                    Interpolation::HashBrace => ch == b'#' && i + 1 < n && bytes[i + 1] == b'{',
                    Interpolation::BackslashParen => {
                        ch == b'\\' && i + 1 < n && bytes[i + 1] == b'('
                    }
                };
                if matched_interp {
                    e.emit(i, i + 2, TokenKind::Keyword);
                    i += 2;
                    line_start = false;
                    if sp + 1 < stack.len() {
                        sp += 1;
                        stack[sp] = CodeMode::InterpExpr;
                        mode = CodeMode::InterpExpr;
                    }
                    continue;
                }
                if S::STRING_ESCAPES && ch == b'\\' {
                    let esc_end = scan_escape(src, i);
                    e.emit(i, esc_end, TokenKind::Escape);
                    i = esc_end;
                    line_start = bytes[i - 1] == b'\n';
                    continue;
                }
                let start = i;
                loop {
                    line_start = bytes[i] == b'\n';
                    i += 1;
                    if i >= n {
                        break;
                    }
                    let b = bytes[i];
                    if b == quote || (!multiline && b == b'\n') {
                        break;
                    }
                    if b == b'\\'
                        && (S::STRING_ESCAPES
                            || matches!(interp_kind, Interpolation::BackslashParen))
                    {
                        break;
                    }
                    match interp_kind {
                        Interpolation::DollarBrace if b == b'$' => break,
                        Interpolation::HashBrace if b == b'#' => break,
                        _ => {}
                    }
                }
                e.emit(start, i, TokenKind::String);
            }
            CodeMode::Root | CodeMode::InterpExpr | CodeMode::InterpNested => {
                let ch = bytes[i];
                if let Some((interp_kind, _)) = S::INTERPOLATION
                    && matches!(mode, CodeMode::InterpExpr | CodeMode::InterpNested)
                {
                    let (open_b, close_b) = match interp_kind {
                        Interpolation::BackslashParen => (b'(', b')'),
                        _ => (b'{', b'}'),
                    };
                    if ch == open_b {
                        e.emit(i, i + 1, TokenKind::Punctuation);
                        i += 1;
                        line_start = false;
                        if sp + 1 < stack.len() {
                            sp += 1;
                            stack[sp] = CodeMode::InterpNested;
                            mode = CodeMode::InterpNested;
                        }
                        continue;
                    }
                    if ch == close_b {
                        let kind = if mode == CodeMode::InterpExpr {
                            TokenKind::Keyword
                        } else {
                            TokenKind::Punctuation
                        };
                        e.emit(i, i + 1, kind);
                        i += 1;
                        line_start = false;
                        if sp > 0 {
                            sp -= 1;
                            mode = stack[sp];
                        }
                        continue;
                    }
                }

                if SpecTables::<S>::RULE_BYTE[ch as usize] {
                    if ch == b'.' && i + 1 < n && is_digit(bytes[i + 1]) {
                        let end = scan_number(src, i);
                        e.emit(i, end, TokenKind::Number);
                        i = end;
                        line_start = false;
                        continue;
                    }
                    if SpecTables::<S>::HAS_CUSTOM
                        && SpecTables::<S>::IS_CUSTOM_BYTE[ch as usize]
                        && let Some(next) = S::scan(src, i, line_start, e)
                        && next > i
                    {
                        i = next;
                        line_start = bytes[i - 1] == b'\n';
                        continue;
                    }
                    if SpecTables::<S>::HAS_PREFIX_IDENT
                        && SpecTables::<S>::IS_PREFIX_IDENT_BYTE[ch as usize]
                        && let Some(next) =
                            try_prefix_ident(src, i, S::PREFIX_IDENT_CONT, TokenKind::Variable, e)
                    {
                        i = next;
                        line_start = false;
                        continue;
                    }
                    let mut matched_lc = false;
                    for &lc in S::LINE_COMMENTS {
                        if bytes[i..].starts_with(lc.as_bytes()) {
                            let start_body = i + lc.len();
                            let end = match find_byte(&bytes[start_body..], b'\n') {
                                Some(nl) => start_body + nl,
                                None => n,
                            };
                            emit_comment_with_todo(src, i, end, e);
                            i = end;
                            line_start = false;
                            matched_lc = true;
                            break;
                        }
                    }
                    if matched_lc {
                        continue;
                    }
                    if let Some((open_s, close_s)) = S::BLOCK_COMMENT
                        && bytes[i..].starts_with(open_s.as_bytes())
                    {
                        let mut cur = Cursor {
                            src,
                            pos: i + open_s.len(),
                        };
                        if S::NESTED_BLOCK_COMMENTS {
                            cur.scan_nested_comment(open_s, close_s);
                        } else {
                            cur.scan_until(close_s);
                        }
                        emit_comment_with_todo(src, i, cur.pos, e);
                        i = cur.pos;
                        line_start = i > 0 && bytes[i - 1] == b'\n';
                        continue;
                    }
                    if SpecTables::<S>::IS_QUOTE[ch as usize] {
                        if S::TRIPLE_QUOTES && i + 2 < n && bytes[i + 1] == ch && bytes[i + 2] == ch
                        {
                            if SpecTables::<S>::IS_INTERP[ch as usize] {
                                e.emit(i, i + 3, TokenKind::String);
                                i += 3;
                                line_start = false;
                                let next_mode = CodeMode::InterpStr {
                                    quote: ch,
                                    triple: true,
                                    multiline: true,
                                };
                                if sp + 1 < stack.len() {
                                    sp += 1;
                                    stack[sp] = next_mode;
                                    mode = next_mode;
                                }
                            } else {
                                let flags = STR_MULTILINE
                                    | if SpecTables::<S>::IS_RAW[ch as usize] {
                                        STR_RAW
                                    } else {
                                        0
                                    }
                                    | if S::STRING_ESCAPES { STR_ESCAPES } else { 0 };
                                i = scan_string_delim(src, i, i + 3, &[ch, ch, ch], flags, e);
                                line_start = i > 0 && bytes[i - 1] == b'\n';
                            }
                            continue;
                        }
                        if SpecTables::<S>::IS_INTERP[ch as usize] {
                            e.emit(i, i + 1, TokenKind::String);
                            i += 1;
                            line_start = false;
                            let next_mode = CodeMode::InterpStr {
                                quote: ch,
                                triple: false,
                                multiline: SpecTables::<S>::IS_MULTI[ch as usize],
                            };
                            if sp + 1 < stack.len() {
                                sp += 1;
                                stack[sp] = next_mode;
                                mode = next_mode;
                            }
                        } else {
                            let flags = if SpecTables::<S>::IS_MULTI[ch as usize] {
                                STR_MULTILINE
                            } else {
                                0
                            } | if SpecTables::<S>::IS_RAW[ch as usize] {
                                STR_RAW
                            } else {
                                0
                            } | if S::STRING_ESCAPES { STR_ESCAPES } else { 0 };
                            i = scan_string_delim(src, i, i + 1, &[ch], flags, e);
                            line_start = i > 0 && bytes[i - 1] == b'\n';
                        }
                        continue;
                    }
                    if S::TYPE_AFTER_ARROW && ch == b'-' && i + 1 < n && bytes[i + 1] == b'>' {
                        e.emit(i, i + 2, TokenKind::Operator);
                        i += 2;
                        line_start = false;
                        if sp + 1 < stack.len() {
                            sp += 1;
                            stack[sp] = CodeMode::TypeExpect;
                            mode = CodeMode::TypeExpect;
                        }
                        continue;
                    }
                    if ch == b'.' {
                        if i + 2 < n && bytes[i + 1] == b'.' && bytes[i + 2] == b'.' {
                            e.emit(i, i + 3, TokenKind::Punctuation);
                            i += 3;
                        } else if i + 1 < n && bytes[i + 1] == b'.' {
                            e.emit(i, i + 2, TokenKind::Punctuation);
                            i += 2;
                        } else {
                            e.emit(i, i + 1, TokenKind::Punctuation);
                            i += 1;
                            if sp + 1 < stack.len() {
                                sp += 1;
                                stack[sp] = CodeMode::AfterDot;
                                mode = CodeMode::AfterDot;
                            }
                        }
                        line_start = false;
                        continue;
                    }
                }

                if matches!(ch, b' ' | b'\t' | b'\n' | b'\r') {
                    if ch == b'\n' {
                        line_start = true;
                    }
                    i += 1;
                    while i < n {
                        let b = bytes[i];
                        if b == b'\n' {
                            line_start = true;
                            i += 1;
                        } else if matches!(b, b' ' | b'\t' | b'\r') {
                            i += 1;
                        } else {
                            break;
                        }
                    }
                    continue;
                }

                if SpecTables::<S>::IDENT_START[ch as usize] {
                    let start = i;
                    i += 1;
                    while i < n && SpecTables::<S>::IDENT_CONT[bytes[i] as usize] {
                        i += 1;
                    }
                    if S::BANG_MACROS
                        && i < n
                        && bytes[i] == b'!'
                        && (i + 1 >= n || bytes[i + 1] != b'=')
                    {
                        i += 1;
                        e.emit(start, i, TokenKind::Func);
                        line_start = false;
                        continue;
                    }
                    let w = &src[start..i];
                    let kind = words.lookup(w);
                    match kind {
                        TokenKind::Keyword => {
                            e.emit(start, i, TokenKind::Keyword);
                            if SpecTables::<S>::HAS_TYPE_AFTER_KEYWORDS
                                && let Some(ta) = type_after
                                && ta.lookup(w) == TokenKind::Keyword
                                && sp + 1 < stack.len()
                            {
                                sp += 1;
                                stack[sp] = CodeMode::TypeExpect;
                                mode = CodeMode::TypeExpect;
                            }
                        }
                        TokenKind::Type | TokenKind::Constant => {
                            e.emit(start, i, kind);
                        }
                        TokenKind::Plain if has_call_paren(src, i) => {
                            e.emit(start, i, TokenKind::Func);
                        }
                        _ => {}
                    }
                    line_start = false;
                    continue;
                }

                if is_digit(ch) {
                    let end = scan_number(src, i);
                    e.emit(i, end, TokenKind::Number);
                    i = end;
                    line_start = false;
                    continue;
                }

                if SpecTables::<S>::IS_PUNCT[ch as usize] {
                    let start = i;
                    i += 1;
                    if let Some((interp_kind, _)) = S::INTERPOLATION
                        && mode != CodeMode::Root
                    {
                        let (open_b, close_b) = match interp_kind {
                            Interpolation::BackslashParen => (b'(', b')'),
                            _ => (b'{', b'}'),
                        };
                        while i < n {
                            let b = bytes[i];
                            if !SpecTables::<S>::PLAIN_PUNCT[b as usize]
                                || b == open_b
                                || b == close_b
                            {
                                break;
                            }
                            i += 1;
                        }
                    } else {
                        while i < n && SpecTables::<S>::PLAIN_PUNCT[bytes[i] as usize] {
                            i += 1;
                        }
                    }
                    e.emit(start, i, TokenKind::Punctuation);
                    line_start = false;
                    continue;
                }

                if SpecTables::<S>::IS_OPER[ch as usize] {
                    let start = i;
                    i += 1;
                    while i < n && SpecTables::<S>::PLAIN_OPER[bytes[i] as usize] {
                        i += 1;
                    }
                    e.emit(start, i, TokenKind::Operator);
                    line_start = false;
                    continue;
                }

                // Skip unrecognized byte cleanly.
                line_start = false;
                i += 1;
            }
        }
    }
}
