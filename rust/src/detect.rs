use crate::Registry;
use crate::cursor::{find_byte, find_bytes};
use crate::generated::detect::{
    DETECT_FEAT_COUNT, DETECT_LANG_BIAS, DETECT_LANG_COUNT, DETECT_LANG_NAMES, DETECT_MAX_BYTES,
    ENTRIES, FEATS, PREFIXES, SHEBANGS,
};

#[inline]
fn is_ascii_ws(c: u8) -> bool {
    matches!(c, b' ' | b'\t' | b'\n' | b'\r')
}

#[inline]
fn is_ident_start(c: u8) -> bool {
    c.is_ascii_alphabetic() || c == b'_'
}

#[inline]
fn is_ident_cont(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'_'
}

fn check_fast_prefix(b: &[u8]) -> Option<&'static str> {
    let mut ts = 0;
    let n = b.len();
    while ts < n && is_ascii_ws(b[ts]) {
        ts += 1;
    }
    let mut te = n;
    while te > ts && is_ascii_ws(b[te - 1]) {
        te -= 1;
    }
    if ts >= te {
        return Some("plain");
    }
    let s = &b[ts..te];
    if s.starts_with(b"#!") {
        let line = match find_byte(s, b'\n') {
            Some(nl) => &s[..nl],
            None => s,
        };
        for r in SHEBANGS {
            if find_bytes(line, r.needle.as_bytes()).is_some() {
                return Some(r.lang);
            }
        }
    }
    for r in PREFIXES {
        let pb = r.prefix.as_bytes();
        let matched = if r.fold {
            s.len() >= pb.len() && s[..pb.len()].eq_ignore_ascii_case(pb)
        } else {
            s.starts_with(pb)
        };
        if matched {
            return Some(r.lang);
        }
    }
    None
}

fn isqrt64(x: i64) -> i64 {
    if x <= 0 {
        return 0;
    }
    let mut r: i64 = 1;
    while r * r <= x {
        r <<= 1;
    }
    let mut lo = r >> 1;
    let mut hi = r;
    while lo < hi {
        let mid = (lo + hi + 1) >> 1;
        if mid <= x / mid {
            lo = mid;
        } else {
            hi = mid - 1;
        }
    }
    lo
}

struct Scorer {
    scores: [i32; DETECT_LANG_COUNT],
    seen: [u64; DETECT_FEAT_COUNT.div_ceil(64)],
    hits: usize,
}

impl Scorer {
    fn new() -> Self {
        Self {
            scores: [0; DETECT_LANG_COUNT],
            seen: [0; DETECT_FEAT_COUNT.div_ceil(64)],
            hits: 0,
        }
    }

    fn add_key(&mut self, k: &[u8]) {
        let Ok(id) = FEATS.binary_search_by_key(&k, |f| f.key.as_bytes()) else {
            return;
        };
        let word = id >> 6;
        let bit = 1u64 << (id & 63);
        if self.seen[word] & bit != 0 {
            return;
        }
        self.seen[word] |= bit;
        self.hits += 1;
        let f = &FEATS[id];
        let start = f.off as usize;
        let end = start + usize::from(f.cnt);
        for e in &ENTRIES[start..end] {
            self.scores[usize::from(e.lang)] += i32::from(e.weight);
        }
    }

    fn add_prefixed(&mut self, pfx: &[u8], val: &[u8]) {
        let lp = pfx.len();
        let lv = val.len();
        if lp + lv > 48 {
            return;
        }
        let mut buf = [0u8; 48];
        buf[..lp].copy_from_slice(pfx);
        buf[lp..lp + lv].copy_from_slice(val);
        self.add_key(&buf[..lp + lv]);
    }

    fn add_prefixed_lower(&mut self, pfx: &[u8], val: &[u8]) {
        let lp = pfx.len();
        let lv = val.len();
        if lp + lv > 48 {
            return;
        }
        let mut buf = [0u8; 48];
        buf[..lp].copy_from_slice(pfx);
        for (dst, &c) in buf[lp..lp + lv].iter_mut().zip(val) {
            *dst = c.to_ascii_lowercase();
        }
        self.add_key(&buf[..lp + lv]);
    }

    fn add_prefixed_suffix(&mut self, pfx: &[u8], val: &[u8], suf: &[u8]) {
        let lp = pfx.len();
        let lv = val.len();
        let ls = suf.len();
        if lp + lv + ls > 48 {
            return;
        }
        let mut buf = [0u8; 48];
        buf[..lp].copy_from_slice(pfx);
        buf[lp..lp + lv].copy_from_slice(val);
        buf[lp + lv..lp + lv + ls].copy_from_slice(suf);
        self.add_key(&buf[..lp + lv + ls]);
    }

    fn add_lw2(&mut self, w1: &[u8], w2: &[u8]) {
        let l1 = w1.len();
        let l2 = w2.len();
        if 5 + l1 + l2 > 48 {
            return;
        }
        let mut buf = [0u8; 48];
        buf[..4].copy_from_slice(b"LW2:");
        buf[4..4 + l1].copy_from_slice(w1);
        buf[4 + l1] = b' ';
        buf[5 + l1..5 + l1 + l2].copy_from_slice(w2);
        self.add_key(&buf[..5 + l1 + l2]);
    }
}

fn score_detect(b: &[u8], s: &mut Scorer) {
    let n = b.len();
    let mut ts = 0;
    while ts < n && is_ascii_ws(b[ts]) {
        ts += 1;
    }
    let mut te = n;
    while te > ts && is_ascii_ws(b[te - 1]) {
        te -= 1;
    }
    if ts >= te {
        return;
    }

    let (first_b, last_b) = (b[ts], b[te - 1]);
    if first_b == b'{' && last_b == b'}' {
        s.add_key(b"F:wrap_brace");
    } else if first_b == b'[' && last_b == b']' {
        s.add_key(b"F:wrap_bracket");
    } else if first_b == b'<' && last_b == b'>' {
        s.add_key(b"F:wrap_angle");
    }
    if ts + 4 <= n && &b[ts..ts + 4] == b"---\n" && find_bytes(&b[ts + 4..], b"\n---").is_some() {
        s.add_key(b"F:frontmatter");
    }

    let mut i = 0;
    let mut non_empty_lines: usize = 0;
    let mut semi_eol_lines: usize = 0;
    let mut colon_eol_lines: usize = 0;
    let mut brace_eol_lines: usize = 0;
    let mut tab_indent_lines: usize = 0;
    let mut space2_indent_lines: usize = 0;
    let mut space4_indent_lines: usize = 0;
    let mut key_colon_lines: usize = 0;
    let mut key_eq_lines: usize = 0;
    let mut dot_key_eq_lines: usize = 0;
    let mut digit_bol_lines: usize = 0;
    let mut col0_pm_lines: usize = 0;
    let mut bracket_lines: usize = 0;
    let mut quoted_colon_hits: usize = 0;
    let mut brace_count: usize = 0;
    let mut brace_depth: usize = 0;
    let mut max_brace_depth: usize = 0;
    let mut punct_chars: usize = 0;
    let mut alpha_chars: usize = 0;
    let mut non_ascii_bytes: usize = 0;
    let mut non_ws_chars: usize = 0;
    let mut word_count: usize = 0;
    let mut lower_word_count: usize = 0;
    let mut upper_word_count: usize = 0;
    let mut camel_word_count: usize = 0;
    let mut snake_word_count: usize = 0;
    let mut prose_punct_hits: usize = 0;
    let mut ts_hits: usize = 0;
    let mut dotted_quad_hits: usize = 0;
    let mut upper_tags: usize = 0;
    let mut close_tags: usize = 0;
    let mut at_line_start = true;

    while i < n {
        let mut c = b[i];

        if at_line_start {
            let line_start_pos = i;
            let mut indent_spaces = 0usize;
            if c == b'\t' {
                tab_indent_lines += 1;
            }
            while i < n && (b[i] == b' ' || b[i] == b'\t') {
                if b[i] == b' ' {
                    indent_spaces += 1;
                }
                i += 1;
            }
            if i >= n {
                break;
            }
            if b[i] == b'\n' || b[i] == b'\r' {
                i += 1;
                continue;
            }
            at_line_start = false;
            non_empty_lines += 1;
            if indent_spaces == 2 {
                space2_indent_lines += 1;
            } else if indent_spaces == 4 {
                space4_indent_lines += 1;
            }

            let le = match find_byte(&b[i..], b'\n') {
                Some(nl) => i + nl,
                None => n,
            };
            let mut rle = le;
            while rle > i && matches!(b[rle - 1], b' ' | b'\t' | b'\r') {
                rle -= 1;
            }
            if rle > i {
                match b[rle - 1] {
                    b';' => semi_eol_lines += 1,
                    b':' => colon_eol_lines += 1,
                    b'{' | b'}' => brace_eol_lines += 1,
                    _ => {}
                }
            }

            let c0 = b[i];
            if c0.is_ascii_digit() {
                digit_bol_lines += 1;
            } else if is_ident_start(c0) {
                let mut j = i + 1;
                let mut has_up = c0.is_ascii_uppercase();
                let mut has_lo = c0.is_ascii_lowercase();
                while j < le && is_ident_cont(b[j]) {
                    if b[j].is_ascii_uppercase() {
                        has_up = true;
                    } else if b[j].is_ascii_lowercase() {
                        has_lo = true;
                    }
                    j += 1;
                }
                if j - i <= 24 {
                    let lw = &b[i..j];
                    s.add_prefixed(b"LW:", lw);
                    if has_up && !has_lo {
                        s.add_prefixed_lower(b"LWL:", lw);
                    }
                    let mut k = j;
                    let mut has_dot = false;
                    while k < le && (b[k] == b'-' || b[k] == b'.') {
                        if b[k] == b'.' {
                            has_dot = true;
                        }
                        k += 1;
                        while k < le && is_ident_cont(b[k]) {
                            k += 1;
                        }
                    }
                    let mut ks = k;
                    while ks < le && (b[ks] == b' ' || b[ks] == b'\t') {
                        ks += 1;
                    }
                    if ks < le
                        && b[ks] == b':'
                        && (ks + 1 == le || matches!(b[ks + 1], b' ' | b'\t' | b'\r'))
                    {
                        key_colon_lines += 1;
                    } else if ks < le && b[ks] == b'=' && (ks + 1 == le || b[ks + 1] != b'=') {
                        key_eq_lines += 1;
                        if has_dot {
                            dot_key_eq_lines += 1;
                        }
                    }
                    if j - i <= 14 {
                        let mut k2 = j;
                        while k2 < le && (b[k2] == b' ' || b[k2] == b'\t') {
                            k2 += 1;
                        }
                        if k2 > j && k2 < le {
                            let c2 = b[k2];
                            if is_ident_start(c2) {
                                let mut k3 = k2 + 1;
                                while k3 < le && is_ident_cont(b[k3]) {
                                    k3 += 1;
                                }
                                if k3 - k2 <= 14 {
                                    s.add_lw2(lw, &b[k2..k3]);
                                }
                            } else if c2 == b'"' {
                                s.add_lw2(lw, b"\"");
                            } else if c2 == b'{' {
                                s.add_lw2(lw, b"{");
                            }
                        }
                    }
                }
            } else if (33..128).contains(&c0) {
                if c0 == b'[' && rle - i >= 3 && b[rle - 1] == b']' {
                    let inner = &b[i + 1..rle - 1];
                    if find_byte(inner, b',').is_none()
                        && find_byte(inner, b'"').is_none()
                        && find_byte(inner, b'{').is_none()
                    {
                        bracket_lines += 1;
                    }
                }
                let mut j = i;
                while j < le && j - i < 3 && (33..128).contains(&b[j]) && !is_ident_cont(b[j]) {
                    j += 1;
                }
                if j > i {
                    let lp = &b[i..j];
                    s.add_prefixed(b"LP:", lp);
                    if lp.len() >= 2 {
                        s.add_prefixed(b"LP:", &lp[..1]);
                    }
                    if i == line_start_pos && (c0 == b'+' || c0 == b'-') && j - i == 1 {
                        col0_pm_lines += 1;
                    }
                }
            }
            c = b[i];
        }

        if c == b'\n' {
            at_line_start = true;
            i += 1;
            continue;
        }
        if matches!(c, b' ' | b'\t' | b'\r') {
            i += 1;
            continue;
        }

        non_ws_chars += 1;

        if c >= 128 {
            let mut j = i + 1;
            while j < n && b[j] >= 128 {
                j += 1;
            }
            let run = j - i;
            non_ascii_bytes += run;
            non_ws_chars += run - 1;
            i = j;
            continue;
        }

        if is_ident_start(c) {
            let mut j = i + 1;
            let mut has_upper = c.is_ascii_uppercase();
            let mut has_lower = c.is_ascii_lowercase();
            let mut has_under = c == b'_';
            while j < n && is_ident_cont(b[j]) {
                let cj = b[j];
                if cj.is_ascii_uppercase() {
                    has_upper = true;
                } else if cj.is_ascii_lowercase() {
                    has_lower = true;
                } else if cj == b'_' {
                    has_under = true;
                }
                j += 1;
            }
            let wlen = j - i;
            alpha_chars += wlen;
            non_ws_chars += wlen - 1;
            word_count += 1;
            if has_lower && !has_upper && !has_under {
                lower_word_count += 1;
            }
            if has_upper && has_lower {
                camel_word_count += 1;
            }
            if has_upper && !has_lower && wlen >= 2 {
                upper_word_count += 1;
            }
            if has_under && wlen >= 3 {
                snake_word_count += 1;
            }

            if wlen <= 24 {
                let w = &b[i..j];
                s.add_prefixed(b"W:", w);
                if has_upper && !has_lower {
                    s.add_prefixed_lower(b"WL:", w);
                }
                if j < n {
                    let nx = b[j];
                    if nx == b'!' {
                        s.add_prefixed_suffix(b"WA:", w, b"!");
                    } else if nx == b':' {
                        if j + 1 < n && b[j + 1] == b':' {
                            s.add_prefixed_suffix(b"WA:", w, b"::");
                        } else {
                            s.add_prefixed_suffix(b"WA:", w, b":");
                            let mut t0 = j + 1;
                            while t0 < n && (b[t0] == b' ' || b[t0] == b'\t') {
                                t0 += 1;
                            }
                            if t0 < n && is_ident_start(b[t0]) {
                                let mut t1 = t0 + 1;
                                while t1 < n && is_ident_cont(b[t1]) {
                                    t1 += 1;
                                }
                                if t1 - t0 <= 16 {
                                    s.add_prefixed(b"TCOL:", &b[t0..t1]);
                                }
                            }
                        }
                    } else if nx == b'(' {
                        s.add_prefixed_suffix(b"WA:", w, b"(");
                    } else if nx == b'.' && j + 1 < n && b[j + 1].is_ascii_alphabetic() {
                        s.add_prefixed_suffix(b"WA:", w, b".");
                    } else if nx == b'=' && (j + 1 >= n || b[j + 1] != b'=') {
                        s.add_prefixed_suffix(b"WA:", w, b"=");
                    } else if nx == b'<' && j + 1 < n && b[j + 1].is_ascii_alphabetic() {
                        s.add_prefixed_suffix(b"WA:", w, b"<");
                    } else if (nx == b'"' || nx == b'\'') && wlen == 1 {
                        s.add_prefixed_suffix(b"WA:", w, b"\"");
                    } else if nx == b'-' && j + 1 < n && b[j + 1] == b'>' {
                        s.add_prefixed_suffix(b"WA:", w, b"->");
                    } else if nx == b'-' && j + 1 < n && b[j + 1].is_ascii_alphabetic() {
                        let mut k = j + 1;
                        while k < n && (is_ident_cont(b[k]) || b[k] == b'-') {
                            k += 1;
                        }
                        if k - i <= 24 {
                            s.add_prefixed(b"WH:", &b[i..k]);
                            if wlen <= 6 {
                                s.add_prefixed_suffix(b"WA:", w, b"-");
                            }
                        }
                    }
                }
            }
            i = j;
            continue;
        }

        if c.is_ascii_digit() {
            let mut j = i + 1;
            let mut dots = 0usize;
            while j < n && (b[j].is_ascii_digit() || matches!(b[j], b'.' | b'_' | b'x' | b'X')) {
                if b[j] == b'.' {
                    dots += 1;
                }
                j += 1;
            }
            if dots == 3 && j - i <= 15 {
                dotted_quad_hits += 1;
            }
            let is_ts = (j - i == 4
                && i + 9 < n
                && (b[i + 4] == b'-' || b[i + 4] == b'/')
                && b[i + 5].is_ascii_digit()
                && b[i + 6].is_ascii_digit()
                && b[i + 7] == b[i + 4])
                || (j - i == 2
                    && i + 7 < n
                    && b[i + 2] == b':'
                    && b[i + 3].is_ascii_digit()
                    && b[i + 4].is_ascii_digit()
                    && b[i + 5] == b':')
                || (j - i == 6
                    && i + 12 < n
                    && b[i + 6] == b' '
                    && b[i + 7].is_ascii_digit()
                    && b[i + 8].is_ascii_digit()
                    && b[i + 12].is_ascii_digit());
            if is_ts {
                ts_hits += 1;
            }
            if j < n && (b[j].is_ascii_alphabetic() || b[j] == b'%') {
                let mut u = j;
                while u < n && (b[u].is_ascii_alphabetic() || b[u] == b'%') && u - j < 5 {
                    u += 1;
                }
                if u >= n || !is_ident_cont(b[u]) {
                    s.add_prefixed(b"U:", &b[j..u]);
                }
            }
            non_ws_chars += j - i - 1;
            i = j;
            continue;
        }

        if c == b'"' || c == b'\'' {
            let q = c;
            punct_chars += 1;
            s.add_prefixed(b"S:", &b[i..i + 1]);
            if i + 2 < n && b[i + 1] == q && b[i + 2] == q {
                s.add_prefixed(b"S:", &b[i..i + 3]);
                i += 3;
                continue;
            }
            let mut j = i + 1;
            while j < n && j - i < 80 && b[j] != q && b[j] != b'\n' {
                if b[j] == b'\\' && j + 1 < n {
                    j += 2;
                    continue;
                }
                j += 1;
            }
            if j < n && b[j] == q {
                let mut k = j + 1;
                while k < n && (b[k] == b' ' || b[k] == b'\t') {
                    k += 1;
                }
                if k < n && b[k] == b':' {
                    quoted_colon_hits += 1;
                }
                i = j + 1;
                continue;
            }
            i += 1;
            continue;
        }

        punct_chars += 1;
        if c == b'{' {
            brace_count += 1;
            brace_depth += 1;
            if brace_depth > max_brace_depth {
                max_brace_depth = brace_depth;
            }
        } else if c == b'}' {
            brace_count += 1;
            brace_depth = brace_depth.saturating_sub(1);
        }
        if (c == b'.' || c == b',') && i + 1 < n && b[i + 1] == b' ' {
            prose_punct_hits += 1;
        }

        if matches!(c, b'@' | b'$' | b'#' | b'\\' | b':' | b'%') && i + 1 < n {
            let nx = b[i + 1];
            if nx.is_ascii_alphabetic() || nx == b'_' {
                let mut j = i + 2;
                while j < n
                    && (is_ident_cont(b[j]) || (matches!(c, b'@' | b'#' | b'$') && b[j] == b'-'))
                {
                    j += 1;
                }
                if j - i <= 24 {
                    s.add_prefixed(b"P:", &b[i..j]);
                    s.add_prefixed(b"S:", &b[i..i + 1]);
                    s.add_prefixed(b"PFX:", &b[i..i + 1]);
                    if j < n && b[j] == b':' {
                        s.add_prefixed_suffix(b"PFX:", &b[i..i + 1], b":");
                    }
                    i = j;
                    continue;
                }
            }
        }

        if c == b'<' && i + 1 < n {
            let nx = b[i + 1];
            if nx == b'/' && i + 2 < n && b[i + 2].is_ascii_alphabetic() {
                close_tags += 1;
                let mut j = i + 2;
                while j < n && (is_ident_cont(b[j]) || b[j] == b'-' || b[j] == b':') {
                    j += 1;
                }
                if j - i <= 24 {
                    s.add_prefixed_lower(b"TC:", &b[i + 2..j]);
                }
                s.add_key(b"S:</");
                i = j;
                continue;
            } else if nx.is_ascii_alphabetic() {
                let mut j = i + 1;
                while j < n && (is_ident_cont(b[j]) || b[j] == b'-' || b[j] == b':') {
                    j += 1;
                }
                if j < n && matches!(b[j], b' ' | b'\t' | b'\n' | b'\r' | b'>' | b'/') {
                    let tag = &b[i + 1..j];
                    if nx.is_ascii_uppercase() {
                        upper_tags += 1;
                    }
                    if tag.len() <= 20 {
                        s.add_prefixed_lower(b"T:", tag);
                        if let Some(col) = find_byte(tag, b':')
                            && col > 0
                        {
                            s.add_prefixed_lower(b"T:", &tag[..col + 1]);
                        }
                    }
                }
            }
        }

        let mut j = i + 1;
        while j < n
            && j - i < 3
            && (33..128).contains(&b[j])
            && !is_ident_cont(b[j])
            && b[j] != b'"'
            && b[j] != b'\''
        {
            j += 1;
        }
        if (33..128).contains(&c) {
            let sym = &b[i..j];
            s.add_prefixed(b"S:", sym);
            if sym.len() == 3 {
                s.add_prefixed(b"S:", &sym[..2]);
            }
            if sym.len() >= 2 {
                s.add_prefixed(b"S:", &sym[..1]);
            }
        }
        non_ws_chars += j - i - 1;
        i = j;
    }

    if non_empty_lines <= 1 {
        s.add_key(b"F:single_line");
    } else if non_empty_lines <= 4 {
        s.add_key(b"F:few_lines");
    }
    if non_empty_lines > 0 {
        let nel = non_empty_lines as f64;
        if semi_eol_lines >= 2 || (semi_eol_lines as f64) / nel >= 0.35 {
            s.add_key(b"F:semi_eol");
        }
        if colon_eol_lines >= 2 || (colon_eol_lines as f64) / nel >= 0.25 {
            s.add_key(b"F:colon_eol");
        }
        if brace_eol_lines >= 2 {
            s.add_key(b"F:brace_eol");
        }
        if tab_indent_lines >= 2 {
            s.add_key(b"F:tab_indent");
        }
        if space2_indent_lines >= 2 || (non_empty_lines <= 5 && space2_indent_lines >= 1) {
            s.add_key(b"F:space2_indent");
        }
        if space4_indent_lines >= 2 || (non_empty_lines <= 5 && space4_indent_lines >= 1) {
            s.add_key(b"F:space4_indent");
        }
        if col0_pm_lines >= 1 {
            s.add_key(b"F:col0_pm");
        }
        if col0_pm_lines >= 3 {
            s.add_key(b"F:col0_pm_many");
        }
        if key_colon_lines >= 2 || (non_empty_lines <= 5 && key_colon_lines >= 1) {
            s.add_key(b"F:key_colon");
        }
        if key_eq_lines >= 2 || (non_empty_lines <= 5 && key_eq_lines >= 1) {
            s.add_key(b"F:key_eq");
        }
        if dot_key_eq_lines >= 2 || (non_empty_lines <= 5 && dot_key_eq_lines >= 1) {
            s.add_key(b"F:dot_key_eq");
        }
        if digit_bol_lines >= 2 {
            s.add_key(b"F:digit_bol");
        }
        if digit_bol_lines >= 2 && (digit_bol_lines as f64) / nel >= 0.5 {
            s.add_key(b"F:digit_bol_most");
        }
    }

    if bracket_lines >= 1 {
        s.add_key(b"F:bracket_line");
    }
    if quoted_colon_hits >= 1 {
        s.add_key(b"F:quoted_colon");
    }
    if quoted_colon_hits >= 3 {
        s.add_key(b"F:quoted_colon_many");
    }
    if brace_count == 0 {
        s.add_key(b"F:no_braces");
    } else if brace_count >= 4 {
        s.add_key(b"F:many_braces");
    }
    if max_brace_depth >= 2 {
        s.add_key(b"F:brace_depth_2");
    }
    if max_brace_depth >= 3 {
        s.add_key(b"F:brace_depth_3");
    }
    if ts_hits >= 1 {
        s.add_key(b"F:timestamp");
    }
    if ts_hits >= 3 {
        s.add_key(b"F:timestamp_many");
    }
    if dotted_quad_hits >= 1 {
        s.add_key(b"F:dotted_quad");
    }
    if upper_tags >= 1 {
        s.add_key(b"F:upper_tag");
    }
    if close_tags >= 1 {
        s.add_key(b"F:close_tag");
    }

    if non_ws_chars > 0 {
        let punct_ratio = (punct_chars as f64) / (non_ws_chars as f64);
        let text_ratio = ((alpha_chars + non_ascii_bytes) as f64) / (non_ws_chars as f64);
        if punct_ratio < 0.06 {
            s.add_key(b"F:punct_very_low");
        } else if punct_ratio < 0.14 {
            s.add_key(b"F:punct_low");
        } else if punct_ratio > 0.30 {
            s.add_key(b"F:punct_high");
        }
        if text_ratio > 0.78
            && punct_ratio < 0.08
            && (prose_punct_hits >= 2 || non_ascii_bytes >= 12)
        {
            s.add_key(b"F:prose_like");
        }
        if word_count >= 4
            && (lower_word_count as f64) / (word_count as f64) >= 0.65
            && punct_ratio < 0.08
            && brace_count == 0
        {
            s.add_key(b"F:prose_sentence");
        }
    }
    if word_count >= 5 {
        let wc = word_count as f64;
        if (camel_word_count as f64) / wc >= 0.20 {
            s.add_key(b"F:camel_case");
        }
        if (snake_word_count as f64) / wc >= 0.20 {
            s.add_key(b"F:snake_case");
        }
        if (upper_word_count as f64) / wc >= 0.25 {
            s.add_key(b"F:upper_words");
        }
    }
}

fn detect_impl(src: &str, reg: Option<&Registry>) -> &'static str {
    let bytes = src.as_bytes();
    let b = &bytes[..bytes.len().min(DETECT_MAX_BYTES)];
    if let Some(fast) = check_fast_prefix(b)
        && (reg.is_none() || fast == "plain" || reg.is_some_and(|r| r.lookup(fast).is_some()))
    {
        return fast;
    }

    let mut scorer = Scorer::new();
    score_detect(b, &mut scorer);

    let mul = if scorer.hits > 0 {
        isqrt64((scorer.hits as i64) * 256)
    } else {
        16
    };

    let mut best_idx: Option<usize> = None;
    let mut best_val: i64 = 0;
    for c in 0..DETECT_LANG_COUNT {
        let name = DETECT_LANG_NAMES[c];
        if let Some(r) = reg
            && name != "plain"
            && r.lookup(name).is_none()
        {
            continue;
        }
        let val = i64::from(scorer.scores[c]) * 256 + i64::from(DETECT_LANG_BIAS[c]) * mul;
        if best_idx.is_none() || val > best_val {
            best_idx = Some(c);
            best_val = val;
        }
    }
    match best_idx {
        Some(idx) => DETECT_LANG_NAMES[idx],
        None => "plain",
    }
}

/// Guesses the canonical language name for `src` using O(1) prefix inspection
/// and a zero-allocation sparse `int8` linear model. Returns `"plain"` for
/// prose.
#[must_use]
pub fn detect(src: &str) -> &'static str {
    detect_impl(src, None)
}

/// Guesses the canonical language name for `src` restricted to grammars
/// registered in `reg` (plus `"plain"`).
#[must_use]
pub fn detect_in(src: &str, reg: &Registry) -> &'static str {
    detect_impl(src, Some(reg))
}
