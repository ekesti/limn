use super::{
    CC_DIGIT, CC_DOT, CC_IDENT, CC_OPER, CC_OTHER, CC_PUNCT, CC_QUOTE, CC_RULE, CC_SPACE, CodeSpec,
    Interpolation, SpecTables, try_prefix_ident,
};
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

#[inline]
#[allow(clippy::too_many_arguments)]
fn scan_quote<S: CodeSpec>(
    src: &str,
    bytes: &[u8],
    i: &mut usize,
    ch: u8,
    line_start: &mut bool,
    mode: &mut CodeMode,
    stack: &mut [CodeMode; 32],
    sp: &mut usize,
    e: &mut Emitter<'_>,
) {
    let n = bytes.len();
    if S::TRIPLE_QUOTES && *i + 2 < n && bytes[*i + 1] == ch && bytes[*i + 2] == ch {
        if SpecTables::<S>::IS_INTERP[ch as usize] {
            e.emit(*i, *i + 3, TokenKind::String);
            *i += 3;
            *line_start = false;
            let next_mode = CodeMode::InterpStr {
                quote: ch,
                triple: true,
                multiline: true,
            };
            if *sp + 1 < stack.len() {
                *sp += 1;
                stack[*sp] = next_mode;
                *mode = next_mode;
            }
        } else {
            let flags = STR_MULTILINE
                | if SpecTables::<S>::IS_RAW[ch as usize] {
                    STR_RAW
                } else {
                    0
                }
                | if S::STRING_ESCAPES { STR_ESCAPES } else { 0 };
            *i = scan_string_delim(src, *i, *i + 3, &[ch, ch, ch], flags, e);
            *line_start = *i > 0 && bytes[*i - 1] == b'\n';
        }
        return;
    }
    if SpecTables::<S>::IS_INTERP[ch as usize] {
        e.emit(*i, *i + 1, TokenKind::String);
        *i += 1;
        *line_start = false;
        let next_mode = CodeMode::InterpStr {
            quote: ch,
            triple: false,
            multiline: SpecTables::<S>::IS_MULTI[ch as usize],
        };
        if *sp + 1 < stack.len() {
            *sp += 1;
            stack[*sp] = next_mode;
            *mode = next_mode;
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
        *i = scan_string_delim(src, *i, *i + 1, &[ch], flags, e);
        *line_start = *i > 0 && bytes[*i - 1] == b'\n';
    }
}

#[inline]
fn scan_dot(
    src: &str,
    i: &mut usize,
    line_start: &mut bool,
    mode: &mut CodeMode,
    stack: &mut [CodeMode; 32],
    sp: &mut usize,
    e: &mut Emitter<'_>,
) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if *i + 1 < n && is_digit(bytes[*i + 1]) {
        let end = scan_number(src, *i);
        e.emit(*i, end, TokenKind::Number);
        *i = end;
    } else if *i + 2 < n && bytes[*i + 1] == b'.' && bytes[*i + 2] == b'.' {
        e.emit(*i, *i + 3, TokenKind::Punctuation);
        *i += 3;
    } else if *i + 1 < n && bytes[*i + 1] == b'.' {
        e.emit(*i, *i + 2, TokenKind::Punctuation);
        *i += 2;
    } else {
        e.emit(*i, *i + 1, TokenKind::Punctuation);
        *i += 1;
        if *sp + 1 < stack.len() {
            *sp += 1;
            stack[*sp] = CodeMode::AfterDot;
            *mode = CodeMode::AfterDot;
        }
    }
    *line_start = false;
}

#[inline]
#[allow(clippy::too_many_arguments)]
fn scan_ident<S: CodeSpec>(
    src: &str,
    bytes: &[u8],
    i: &mut usize,
    words: &WordTable,
    type_after: Option<&WordTable>,
    line_start: &mut bool,
    mode: &mut CodeMode,
    stack: &mut [CodeMode; 32],
    sp: &mut usize,
    e: &mut Emitter<'_>,
) {
    let n = bytes.len();
    let start = *i;
    *i += 1;
    while *i < n && SpecTables::<S>::IDENT_CONT[bytes[*i] as usize] {
        *i += 1;
    }
    if S::BANG_MACROS && *i < n && bytes[*i] == b'!' && (*i + 1 >= n || bytes[*i + 1] != b'=') {
        *i += 1;
        e.emit(start, *i, TokenKind::Func);
        *line_start = false;
        return;
    }
    let w = &src[start..*i];
    match words.lookup(w) {
        TokenKind::Keyword => {
            e.emit(start, *i, TokenKind::Keyword);
            if SpecTables::<S>::HAS_TYPE_AFTER_KEYWORDS
                && let Some(ta) = type_after
                && ta.lookup(w) == TokenKind::Keyword
                && *sp + 1 < stack.len()
            {
                *sp += 1;
                stack[*sp] = CodeMode::TypeExpect;
                *mode = CodeMode::TypeExpect;
            }
        }
        kind @ (TokenKind::Type | TokenKind::Constant) => {
            e.emit(start, *i, kind);
        }
        TokenKind::Plain if has_call_paren(src, *i) => {
            e.emit(start, *i, TokenKind::Func);
        }
        _ => {}
    }
    *line_start = false;
}

#[inline]
fn scan_punct<S: CodeSpec>(
    bytes: &[u8],
    i: &mut usize,
    line_start: &mut bool,
    mode: CodeMode,
    e: &mut Emitter<'_>,
) {
    let n = bytes.len();
    let start = *i;
    *i += 1;
    if mode != CodeMode::Root
        && let Some((interp_kind, _)) = S::INTERPOLATION
    {
        let (open_b, close_b) = match interp_kind {
            Interpolation::BackslashParen => (b'(', b')'),
            _ => (b'{', b'}'),
        };
        while *i < n {
            let b = bytes[*i];
            if SpecTables::<S>::DISPATCH[b as usize] != CC_PUNCT || b == open_b || b == close_b {
                break;
            }
            *i += 1;
        }
    } else {
        while *i < n && SpecTables::<S>::DISPATCH[bytes[*i] as usize] == CC_PUNCT {
            *i += 1;
        }
    }
    e.emit(start, *i, TokenKind::Punctuation);
    *line_start = false;
}

#[inline]
fn scan_oper<S: CodeSpec>(bytes: &[u8], i: &mut usize, line_start: &mut bool, e: &mut Emitter<'_>) {
    let n = bytes.len();
    let start = *i;
    *i += 1;
    while *i < n && SpecTables::<S>::DISPATCH[bytes[*i] as usize] == CC_OPER {
        *i += 1;
    }
    e.emit(start, *i, TokenKind::Operator);
    *line_start = false;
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
                if mode != CodeMode::Root
                    && let Some((interp_kind, _)) = S::INTERPOLATION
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

                match SpecTables::<S>::DISPATCH[ch as usize] {
                    CC_RULE => {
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
                            && let Some(next) = try_prefix_ident(
                                src,
                                i,
                                S::PREFIX_IDENT_CONT,
                                TokenKind::Variable,
                                e,
                            )
                        {
                            i = next;
                            line_start = false;
                            continue;
                        }
                        if SpecTables::<S>::IS_LINE_COMMENT_BYTE[ch as usize] {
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
                        }
                        if SpecTables::<S>::IS_BLOCK_COMMENT_BYTE[ch as usize]
                            && let Some((open_s, close_s)) = S::BLOCK_COMMENT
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
                            scan_quote::<S>(
                                src,
                                bytes,
                                &mut i,
                                ch,
                                &mut line_start,
                                &mut mode,
                                &mut stack,
                                &mut sp,
                                e,
                            );
                            continue;
                        }
                        if ch == b'-' && S::TYPE_AFTER_ARROW && i + 1 < n && bytes[i + 1] == b'>' {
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
                            scan_dot(
                                src,
                                &mut i,
                                &mut line_start,
                                &mut mode,
                                &mut stack,
                                &mut sp,
                                e,
                            );
                            continue;
                        }
                        if SpecTables::<S>::IDENT_START[ch as usize] {
                            scan_ident::<S>(
                                src,
                                bytes,
                                &mut i,
                                words,
                                type_after,
                                &mut line_start,
                                &mut mode,
                                &mut stack,
                                &mut sp,
                                e,
                            );
                        } else if SpecTables::<S>::IS_PUNCT[ch as usize] {
                            scan_punct::<S>(bytes, &mut i, &mut line_start, mode, e);
                        } else if SpecTables::<S>::IS_OPER[ch as usize] {
                            scan_oper::<S>(bytes, &mut i, &mut line_start, e);
                        } else {
                            line_start = false;
                            i += 1;
                        }
                    }
                    CC_QUOTE => {
                        scan_quote::<S>(
                            src,
                            bytes,
                            &mut i,
                            ch,
                            &mut line_start,
                            &mut mode,
                            &mut stack,
                            &mut sp,
                            e,
                        );
                    }
                    CC_DOT => {
                        scan_dot(
                            src,
                            &mut i,
                            &mut line_start,
                            &mut mode,
                            &mut stack,
                            &mut sp,
                            e,
                        );
                    }
                    CC_SPACE => {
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
                    }
                    CC_IDENT => {
                        scan_ident::<S>(
                            src,
                            bytes,
                            &mut i,
                            words,
                            type_after,
                            &mut line_start,
                            &mut mode,
                            &mut stack,
                            &mut sp,
                            e,
                        );
                    }
                    CC_DIGIT => {
                        let end = scan_number(src, i);
                        e.emit(i, end, TokenKind::Number);
                        i = end;
                        line_start = false;
                    }
                    CC_PUNCT => {
                        scan_punct::<S>(bytes, &mut i, &mut line_start, mode, e);
                    }
                    CC_OPER => {
                        scan_oper::<S>(bytes, &mut i, &mut line_start, e);
                    }
                    _ => {
                        line_start = false;
                        i += 1;
                        while i < n && SpecTables::<S>::DISPATCH[bytes[i] as usize] == CC_OTHER {
                            i += 1;
                        }
                    }
                }
            }
        }
    }
}
