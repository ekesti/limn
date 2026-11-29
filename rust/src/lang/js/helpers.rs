use crate::cursor::{Cursor, is_ident_cont, is_ident_start};
use crate::{Emitter, Grammar, TokenKind};

pub fn is_js_control_flow_with_paren(w: &str) -> bool {
    matches!(
        w,
        "if" | "for"
            | "while"
            | "switch"
            | "catch"
            | "with"
            | "return"
            | "throw"
            | "typeof"
            | "await"
            | "yield"
            | "new"
            | "super"
            | "import"
            | "case"
    )
}

pub fn can_js_keyword_precede_regex(w: &str) -> bool {
    !matches!(w, "this" | "super" | "debugger")
}

pub const fn has_js_call_paren(src: &str, mut pos: usize) -> bool {
    let bytes = src.as_bytes();
    while pos < bytes.len() && matches!(bytes[pos], b' ' | b'\t') {
        pos += 1;
    }
    if pos + 1 < bytes.len() && bytes[pos] == b'?' && bytes[pos + 1] == b'.' {
        pos += 2;
        while pos < bytes.len() && matches!(bytes[pos], b' ' | b'\t') {
            pos += 1;
        }
    }
    pos < bytes.len() && bytes[pos] == b'('
}

pub const fn has_js_prop_colon(src: &str, mut pos: usize) -> bool {
    let bytes = src.as_bytes();
    while pos < bytes.len() && matches!(bytes[pos], b' ' | b'\t') {
        pos += 1;
    }
    if pos + 1 < bytes.len() && bytes[pos] == b'?' && bytes[pos + 1] == b':' {
        return true;
    }
    pos < bytes.len() && bytes[pos] == b':' && (pos + 1 >= bytes.len() || bytes[pos + 1] != b':')
}

const fn skip_js_non_code(bytes: &[u8], mut pos: usize, limit: usize) -> usize {
    let ch = bytes[pos];
    match ch {
        b'"' | b'\'' | b'`' => {
            pos += 1;
            while pos < limit {
                if bytes[pos] == b'\\' {
                    pos += 2;
                    continue;
                }
                if bytes[pos] == ch {
                    return pos + 1;
                }
                if bytes[pos] == b'\n' && ch != b'`' {
                    return pos;
                }
                pos += 1;
            }
            limit
        }
        b'/' => {
            if pos + 1 >= limit {
                return pos;
            }
            if bytes[pos + 1] == b'/' {
                pos += 2;
                while pos < limit && bytes[pos] != b'\n' {
                    pos += 1;
                }
                return pos;
            }
            if bytes[pos + 1] == b'*' {
                pos += 2;
                while pos + 1 < limit && (bytes[pos] != b'*' || bytes[pos + 1] != b'/') {
                    pos += 1;
                }
                if pos + 1 < limit {
                    return pos + 2;
                }
                return limit;
            }
            pos
        }
        _ => pos,
    }
}

pub fn is_js_func_rhs(src: &str, mut pos: usize) -> bool {
    let bytes = src.as_bytes();
    let limit = bytes.len().min(pos + 256);
    while pos < limit && matches!(bytes[pos], b' ' | b'\t') {
        pos += 1;
    }
    if pos + 1 >= limit || bytes[pos] != b'=' || matches!(bytes[pos + 1], b'=' | b'>') {
        return false;
    }
    pos += 1;
    while pos < limit && matches!(bytes[pos], b' ' | b'\t') {
        pos += 1;
    }
    if pos + 6 <= limit
        && &bytes[pos..pos + 5] == b"async"
        && matches!(bytes[pos + 5], b' ' | b'\t')
    {
        pos += 5;
        while pos < limit && matches!(bytes[pos], b' ' | b'\t') {
            pos += 1;
        }
    }
    if pos + 8 <= limit
        && &bytes[pos..pos + 8] == b"function"
        && (pos + 8 == bytes.len() || (!is_ident_cont(bytes[pos + 8]) && bytes[pos + 8] != b'$'))
    {
        return true;
    }

    if pos < limit && bytes[pos] == b'<' {
        pos += 1;
        let mut depth = 1usize;
        while pos < limit && depth > 0 {
            let next = skip_js_non_code(bytes, pos, limit);
            if next != pos {
                pos = next;
                continue;
            }
            match bytes[pos] {
                b'\n' | b';' | b'{' => return false,
                b'<' => depth += 1,
                b'>' if bytes[pos - 1] != b'=' => depth -= 1,
                _ => {}
            }
            pos += 1;
        }
        if depth != 0 {
            return false;
        }
        while pos < limit && matches!(bytes[pos], b' ' | b'\t') {
            pos += 1;
        }
    }

    if pos < limit && bytes[pos] == b'(' {
        pos += 1;
        let mut depth = 1usize;
        while pos < limit && depth > 0 {
            let next = skip_js_non_code(bytes, pos, limit);
            if next != pos {
                pos = next;
                continue;
            }
            match bytes[pos] {
                b';' => return false,
                b'(' => depth += 1,
                b')' => depth -= 1,
                _ => {}
            }
            pos += 1;
        }
        if depth != 0 {
            return false;
        }
        while pos < limit && matches!(bytes[pos], b' ' | b'\t') {
            pos += 1;
        }
        if pos + 1 < limit && bytes[pos] == b'=' && bytes[pos + 1] == b'>' {
            return true;
        }
        if pos < limit && bytes[pos] == b':' {
            pos += 1;
            let mut ret_depth = 0usize;
            while pos < limit {
                let next = skip_js_non_code(bytes, pos, limit);
                if next != pos {
                    pos = next;
                    continue;
                }
                match bytes[pos] {
                    b'\n' | b';' => return false,
                    b',' => {
                        if ret_depth == 0 {
                            return false;
                        }
                    }
                    b')' => {
                        if ret_depth == 0 {
                            return false;
                        }
                        ret_depth -= 1;
                    }
                    b'(' | b'[' | b'{' | b'<' => ret_depth += 1,
                    b']' | b'}' => ret_depth = ret_depth.saturating_sub(1),
                    b'>' if bytes[pos - 1] != b'=' => ret_depth = ret_depth.saturating_sub(1),
                    b'=' if pos + 1 < limit && bytes[pos + 1] == b'>' => return true,
                    _ => {}
                }
                pos += 1;
            }
        }
        return false;
    }

    if pos < limit && (is_ident_start(bytes[pos]) || bytes[pos] == b'$') {
        pos += 1;
        while pos < limit && (is_ident_cont(bytes[pos]) || bytes[pos] == b'$') {
            pos += 1;
        }
        while pos < limit && matches!(bytes[pos], b' ' | b'\t') {
            pos += 1;
        }
        return pos + 1 < limit && bytes[pos] == b'=' && bytes[pos + 1] == b'>';
    }
    false
}

const fn is_regex_flag_byte(ch: u8) -> bool {
    matches!(ch, b'd' | b'g' | b'i' | b'm' | b's' | b'u' | b'v' | b'y')
}

pub fn try_js_slash_regex(src: &str, pos: usize, e: &mut Emitter<'_>) -> Option<usize> {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = pos + 1;
    if i >= n || matches!(bytes[i], b'/' | b'*' | b'\n') {
        return None;
    }
    let mut in_class = false;
    while i < n {
        let ch = bytes[i];
        if ch == b'\n' {
            return None;
        }
        if ch == b'\\' {
            i += 2;
            continue;
        }
        if ch == b'[' {
            in_class = true;
            i += 1;
            continue;
        }
        if ch == b']' {
            in_class = false;
            i += 1;
            continue;
        }
        if ch == b'/' && !in_class {
            i += 1;
            while i < n && is_regex_flag_byte(bytes[i]) {
                i += 1;
            }
            let g = e.lookup("regex");
            e.embed(src, pos, i, g, TokenKind::String);
            return Some(i);
        }
        i += 1;
    }
    None
}

pub fn try_jsx_tag(
    src: &str,
    pos: usize,
    expr_lang: &'static Grammar,
    e: &mut Emitter<'_>,
) -> Option<usize> {
    let bytes = src.as_bytes();
    let n = bytes.len();
    if pos + 1 >= n {
        return None;
    }
    let next = bytes[pos + 1];
    if next != b'>' && next != b'/' && !is_ident_start(next) && next != b'$' {
        return None;
    }
    let mut cur = Cursor { src, pos };
    if cur.has_prefix("<>") {
        e.emit(pos, pos + 2, TokenKind::Punctuation);
        return Some(pos + 2);
    }
    if cur.has_prefix("</>") {
        e.emit(pos, pos + 3, TokenKind::Punctuation);
        return Some(pos + 3);
    }
    let is_close = next == b'/';
    if is_close {
        cur.pos += 2;
        e.emit(pos, pos + 2, TokenKind::Punctuation);
    } else {
        cur.pos += 1;
        e.emit(pos, pos + 1, TokenKind::Punctuation);
    }
    let name_start = cur.pos;
    while cur.pos < n && (is_ident_cont(bytes[cur.pos]) || matches!(bytes[cur.pos], b'.' | b'-')) {
        cur.pos += 1;
    }
    if cur.pos == name_start {
        return None;
    }
    if bytes[name_start].is_ascii_uppercase() {
        e.emit(name_start, cur.pos, TokenKind::Type);
    } else {
        e.emit(name_start, cur.pos, TokenKind::Variable);
    }
    if is_close {
        cur.skip_whitespace();
        if cur.peek() == b'>' {
            e.emit(cur.pos, cur.pos + 1, TokenKind::Punctuation);
            return Some(cur.pos + 1);
        }
        return Some(cur.pos);
    }

    while cur.pos < n {
        cur.skip_whitespace();
        if cur.eof() {
            return Some(cur.pos);
        }
        if cur.has_prefix("/>") {
            e.emit(cur.pos, cur.pos + 2, TokenKind::Punctuation);
            return Some(cur.pos + 2);
        }
        if cur.peek() == b'>' {
            e.emit(cur.pos, cur.pos + 1, TokenKind::Punctuation);
            return Some(cur.pos + 1);
        }
        if cur.peek() == b'{' {
            let open_pos = cur.pos;
            e.emit(open_pos, open_pos + 1, TokenKind::Punctuation);
            cur.pos += 1;
            let closed = cur.scan_balanced(b'{', b'}', true);
            let expr_end = if closed { cur.pos - 1 } else { cur.pos };
            e.embed(
                src,
                open_pos + 1,
                expr_end,
                Some(expr_lang),
                TokenKind::Plain,
            );
            if closed {
                e.emit(expr_end, cur.pos, TokenKind::Punctuation);
            }
            continue;
        }
        let attr_start = cur.pos;
        while cur.pos < n
            && (is_ident_cont(bytes[cur.pos]) || matches!(bytes[cur.pos], b'-' | b':'))
        {
            cur.pos += 1;
        }
        if cur.pos == attr_start {
            cur.pos += 1;
            continue;
        }
        e.emit(attr_start, cur.pos, TokenKind::Property);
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
            }
            b'{' => {
                let open_pos = cur.pos;
                e.emit(open_pos, open_pos + 1, TokenKind::Punctuation);
                cur.pos += 1;
                let closed = cur.scan_balanced(b'{', b'}', true);
                let expr_end = if closed { cur.pos - 1 } else { cur.pos };
                e.embed(
                    src,
                    open_pos + 1,
                    expr_end,
                    Some(expr_lang),
                    TokenKind::Plain,
                );
                if closed {
                    e.emit(expr_end, cur.pos, TokenKind::Punctuation);
                }
            }
            _ => {}
        }
    }
    Some(cur.pos)
}
