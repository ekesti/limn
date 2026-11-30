use crate::cursor::{find_byte, find_bytes, is_ident_cont, is_ident_start};
use crate::generated::detect::{
    BOOSTS, DETECT_LANG_COUNT, DETECT_LANG_NAMES, DETECT_MAX_BYTES, DETECT_MIN_SCORE,
    LINE_CONTAINS, LINE_KEY_SEP, LINE_PREFIX_IDX, LINE_PREFIXES, LINE_RULES, LINE_WRAP, LP_AT_COL0,
    LP_NOT_REPEAT, LR_SPACE_OR_EOL, LR_TRIM_KEY, PREFIXES, SHEBANGS, SYMBOL_IDX, SYMBOLS, WORD_IDX,
    WORDS, WRAPS,
};

fn has_prefix_fold(s: &str, prefix: &str) -> bool {
    let sb = s.as_bytes();
    let pb = prefix.as_bytes();
    sb.len() >= pb.len() && sb[..pb.len()].eq_ignore_ascii_case(pb)
}

fn is_simple_key(s: &[u8]) -> bool {
    !s.is_empty()
        && s.iter()
            .all(|&ch| is_ident_cont(ch) || ch == b'-' || ch == b'.')
}

fn contains_any_byte(hay: &[u8], chars: &[u8]) -> bool {
    hay.iter().any(|b| chars.contains(b))
}

fn add_hits(scores: &mut [i32; DETECT_LANG_COUNT], hits: &[(usize, i32)]) {
    for &(lang, pts) in hits {
        scores[lang] += pts;
    }
}

fn eval_line(scores: &mut [i32; DETECT_LANG_COUNT], line: &[u8]) {
    for r in LINE_RULES {
        match r.kind {
            LINE_WRAP => {
                if line.len() > 2 && line[0] == r.a[0] {
                    let tl = trim_ascii(line);
                    if tl.len() > 2
                        && tl[tl.len() - 1] == r.b[0]
                        && (r.forbid.is_empty() || !contains_any_byte(tl, r.forbid))
                    {
                        add_hits(scores, r.hits);
                    }
                }
            }
            LINE_KEY_SEP => {
                if let Some(pos) = find_byte(line, r.a[0])
                    && pos > 0
                {
                    let key = if r.flags & LR_TRIM_KEY != 0 {
                        trim_ascii(&line[..pos])
                    } else {
                        &line[..pos]
                    };
                    if is_simple_key(key)
                        && (r.flags & LR_SPACE_OR_EOL == 0
                            || pos + 1 == line.len()
                            || line[pos + 1] == b' ')
                    {
                        if !r.b.is_empty() && contains_any_byte(line, r.b) {
                            add_hits(scores, r.alt_hits);
                        } else {
                            add_hits(scores, r.hits);
                        }
                    }
                }
            }
            LINE_CONTAINS
                if find_bytes(line, r.a).is_some()
                    && (r.b.is_empty() || find_bytes(line, r.b).is_some())
                    && (r.forbid.is_empty() || find_bytes(line, r.forbid).is_none()) =>
            {
                add_hits(scores, r.hits);
            }
            _ => {}
        }
    }
}

/// Guesses the canonical language name for `src` using O(1) prefix inspection
/// and a single-pass table-driven scorer. Returns `"plain"` if confidence is
/// low.
#[must_use]
pub fn detect(mut src: &str) -> &'static str {
    if src.len() > DETECT_MAX_BYTES {
        let mut cut = DETECT_MAX_BYTES;
        while cut > 0 && !src.is_char_boundary(cut) {
            cut -= 1;
        }
        src = &src[..cut];
    }
    let trimmed = src.trim();
    if trimmed.is_empty() {
        return "plain";
    }

    if let Some(after_shebang) = trimmed.strip_prefix("#!") {
        let shebang = match after_shebang.find('\n') {
            Some(nl) => &after_shebang[..nl],
            None => after_shebang,
        };
        for r in SHEBANGS {
            if shebang.contains(r.needle) {
                return r.lang;
            }
        }
    }
    for r in PREFIXES {
        let matched = if r.fold {
            has_prefix_fold(trimmed, r.prefix)
        } else {
            trimmed.starts_with(r.prefix)
        };
        if !matched {
            continue;
        }
        if !r.contains.is_empty() && !trimmed[r.prefix.len()..].contains(r.contains) {
            continue;
        }
        if !r.any_of.is_empty() && !r.any_of.iter().any(|needle| trimmed.contains(needle)) {
            continue;
        }
        return r.lang;
    }

    let mut scores = [0i32; DETECT_LANG_COUNT];
    let tb = trimmed.as_bytes();
    let (first, last) = (tb[0], tb[tb.len() - 1]);
    for r in WRAPS {
        if first == r.open && last == r.close {
            add_hits(&mut scores, r.hits);
            break;
        }
    }

    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut i = 0usize;
    let mut at_line_start = true;
    let mut flags = 0u32;

    while i < n {
        if at_line_start {
            let line_start_pos = i;
            while i < n && matches!(bytes[i], b' ' | b'\t') {
                i += 1;
            }
            if i >= n {
                break;
            }
            at_line_start = false;
            let rest = &bytes[i..];
            let line = match find_byte(rest, b'\n') {
                Some(nl) => &rest[..nl],
                None => rest,
            };
            let c0 = bytes[i];
            if c0 < 128 {
                let lo = usize::from(LINE_PREFIX_IDX[usize::from(c0)]);
                let hi = usize::from(LINE_PREFIX_IDX[usize::from(c0) + 1]);
                for r in &LINE_PREFIXES[lo..hi] {
                    if r.flags & LP_AT_COL0 != 0 && i != line_start_pos {
                        continue;
                    }
                    let pb = r.prefix.as_bytes();
                    if !rest.starts_with(pb) {
                        continue;
                    }
                    if r.flags & LP_NOT_REPEAT != 0
                        && (rest.len() <= pb.len() || rest[pb.len()] == c0)
                    {
                        continue;
                    }
                    add_hits(&mut scores, r.hits);
                    break;
                }
            }
            eval_line(&mut scores, line);
        }

        let ch = bytes[i];
        if ch == b'\n' {
            at_line_start = true;
            i += 1;
            continue;
        }

        if is_ident_start(ch) {
            let start = i;
            i += 1;
            while i < n && is_ident_cont(bytes[i]) {
                i += 1;
            }
            if ch < 128 {
                let w = &bytes[start..i];
                let lo = usize::from(WORD_IDX[usize::from(ch)]);
                let hi = usize::from(WORD_IDX[usize::from(ch) + 1]);
                for r in &WORDS[lo..hi] {
                    let wb = r.word.as_bytes();
                    if wb.len() == w.len() && wb == w {
                        let ab = r.after.as_bytes();
                        if !ab.is_empty() && !bytes[i..].starts_with(ab) {
                            continue;
                        }
                        let bb = r.before.as_bytes();
                        if !bb.is_empty()
                            && (start < bb.len() || &bytes[start - bb.len()..start] != bb)
                        {
                            continue;
                        }
                        add_hits(&mut scores, r.hits);
                        break;
                    }
                }
            }
            continue;
        }

        let mut step = 1;
        if ch < 128 {
            let lo = usize::from(SYMBOL_IDX[usize::from(ch)]);
            let hi = usize::from(SYMBOL_IDX[usize::from(ch) + 1]);
            for r in &SYMBOLS[lo..hi] {
                if bytes[i..].starts_with(r.token.as_bytes()) {
                    flags |= r.flag;
                    add_hits(&mut scores, r.hits);
                    step = r.advance;
                    break;
                }
            }
        }
        i += step;
    }

    if flags != 0 {
        for r in BOOSTS {
            if flags & r.req_flag == 0 {
                continue;
            }
            let s = scores[r.src];
            let rv = scores[r.rival];
            if s > 0 && (s > rv || (r.win_tie && s == rv)) {
                scores[r.dst] += s + r.bonus;
            }
        }
    }

    let mut best_idx: Option<usize> = None;
    let mut best_score = DETECT_MIN_SCORE;
    for (idx, &s) in scores.iter().enumerate() {
        if s > best_score {
            best_score = s;
            best_idx = Some(idx);
        }
    }
    match best_idx {
        Some(idx) => DETECT_LANG_NAMES[idx],
        None => "plain",
    }
}

fn trim_ascii(mut b: &[u8]) -> &[u8] {
    while let Some(&first) = b.first()
        && matches!(first, b' ' | b'\t' | b'\r' | b'\n')
    {
        b = &b[1..];
    }
    while let Some(&last) = b.last()
        && matches!(last, b' ' | b'\t' | b'\r' | b'\n')
    {
        b = &b[..b.len() - 1];
    }
    b
}
