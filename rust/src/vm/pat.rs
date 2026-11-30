use super::{
    BYTE_CC, CompiledVM, PAT_OP_ANY_UTF8, PAT_OP_ASSERT, PAT_OP_BALANCED, PAT_OP_CAP_RUN,
    PAT_OP_CHOICE, PAT_OP_CLASS, PAT_OP_COMMIT, PAT_OP_EMBED, PAT_OP_EMIT, PAT_OP_EMIT_TABLE,
    PAT_OP_JUMP, PAT_OP_LINE_CONT_LIMIT, PAT_OP_LIT, PAT_OP_LIT_FOLD, PAT_OP_LOOK, PAT_OP_MARK,
    PAT_OP_NOT_CLASS, PAT_OP_RET, PAT_OP_SCAN_CAP_CLOSE, PAT_OP_SCAN_ESCAPE,
    PAT_OP_SCAN_INDENT_BLOCK, PAT_OP_SET_LIMIT, PAT_OP_SKIP_TO_LIMIT, PAT_OP_SPAN, PAT_OP_SPAN_NOT,
    PAT_OP_STD_NUM, PAT_OP_TABLE_HAS, PAT_OP_UNTIL, find_nl, has_bit, is_word_space, match_prefix,
    skip_utf8_char, token_kind,
};
use crate::cursor::{
    Cursor, emit_comment_with_todo, find_byte, find_bytes, is_digit, scan_escape, scan_number,
};
use crate::{Emitter, TokenKind};

#[derive(Clone, Copy, Default)]
pub(super) struct PatAction {
    a: usize,
    b: usize,
    kind: TokenKind,
    mode: u8,
    arg1: u8,
    arg2: u8,
    is_embed: bool,
    todo: bool,
}

#[derive(Clone, Copy, Default)]
struct PatBT {
    cur: u32,
    limit: u32,
    cap_start: u32,
    cap_end: u32,
    fail_pc: u16,
    n_acts: u8,
}

#[inline]
pub(super) fn exec_pat_match(src: &str, pos: usize, cm: &CompiledVM, off: u16) -> bool {
    run_pat(src, pos, src.len(), 0, 0, off, cm, None, None).is_some()
}

fn skip_code_non_text(src: &[u8], pos: usize, limit: usize) -> usize {
    let b = src[pos];
    if matches!(b, b'"' | b'\'' | b'`') {
        let mut cur = pos + 1;
        while cur < limit {
            if src[cur] == b'\\' && cur + 1 < limit {
                cur += 2;
                continue;
            }
            if src[cur] == b {
                return cur + 1;
            }
            cur += 1;
        }
        return limit;
    }
    if b == b'/' && pos + 1 < limit {
        if src[pos + 1] == b'/' {
            return find_nl(src, pos + 2, limit);
        }
        if src[pos + 1] == b'*' {
            return find_bytes(&src[pos + 2..limit], b"*/")
                .map(|idx| pos + 2 + idx + 2)
                .unwrap_or(limit);
        }
    }
    pos
}

fn find_until(
    src: &[u8],
    cur: usize,
    limit: usize,
    close_str: &[u8],
    fold: bool,
    tag_boundary: bool,
) -> Option<usize> {
    let clen = close_str.len();
    if clen == 0 || limit - cur < clen {
        return None;
    }
    if !fold && !tag_boundary {
        return find_bytes(&src[cur..limit], close_str).map(|idx| cur + idx);
    }
    let end = limit - clen;
    for i in cur..=end {
        if !match_prefix(src, i, close_str, fold) {
            continue;
        }
        if tag_boundary {
            let after = i + clen;
            if after < limit && !matches!(src[after], b'>' | b' ' | b'\t' | b'\n' | b'\r' | b'/') {
                continue;
            }
        }
        return Some(i);
    }
    None
}

fn first_word(s: &[u8]) -> &[u8] {
    let mut i = 0;
    while i < s.len() && matches!(s[i], b' ' | b'\t') {
        i += 1;
    }
    let start = i;
    while i < s.len() && !is_word_space(s[i]) {
        i += 1;
    }
    &s[start..i]
}

#[inline]
fn trim_right_hspace(src: &[u8], a: usize, mut b: usize) -> usize {
    while b > a && matches!(src[b - 1], b' ' | b'\t' | b'\r') {
        b -= 1;
    }
    b
}

#[allow(clippy::too_many_arguments, clippy::too_many_lines)]
pub(super) fn run_pat(
    src_str: &str,
    start_pos: usize,
    mut limit: usize,
    mut cap_start: usize,
    mut cap_end: usize,
    start_off: u16,
    cm: &CompiledVM,
    mut e: Option<&mut Emitter<'_>>,
    mut acts: Option<&mut [PatAction; 16]>,
) -> Option<usize> {
    let src = src_str.as_bytes();
    let code = cm.pat_code;
    let mut pc = start_off as usize;
    let mut cur = start_pos;
    let mut marks = [0usize; 16];
    let mut n_acts = 0usize;
    let mut bt = [PatBT::default(); 16];
    let mut sp = 0usize;

    loop {
        let op = code[pc];
        pc += 1;
        let mut failed = false;

        match op {
            PAT_OP_RET => {
                if let (Some(em), Some(act_buf)) = (e.as_deref_mut(), acts.as_deref_mut()) {
                    for i in 1..n_acts {
                        let act = act_buf[i];
                        let mut j = i;
                        while j > 0 && act_buf[j - 1].a > act.a {
                            act_buf[j] = act_buf[j - 1];
                            j -= 1;
                        }
                        act_buf[j] = act;
                    }
                    for act in &act_buf[..n_acts] {
                        if act.b <= act.a {
                            continue;
                        }
                        if act.is_embed {
                            match act.mode {
                                0 => {
                                    em.embed(
                                        src_str,
                                        act.a,
                                        act.b,
                                        Some(cm.embeds[act.arg1 as usize]()),
                                        token_kind(act.arg2),
                                    );
                                }
                                1 => {
                                    let g = em.lookup(cm.strings[act.arg1 as usize]);
                                    em.embed(src_str, act.a, act.b, g, TokenKind::Plain);
                                }
                                2 => {
                                    let lang = first_word(
                                        &src[marks[act.arg1 as usize]..marks[act.arg2 as usize]],
                                    );
                                    if !lang.is_empty()
                                        && let Ok(ls) = std::str::from_utf8(lang)
                                    {
                                        let g = em.lookup(ls);
                                        em.embed(src_str, act.a, act.b, g, TokenKind::Plain);
                                    } else {
                                        em.emit(act.a, act.b, TokenKind::Plain);
                                    }
                                }
                                _ => {}
                            }
                        } else if act.todo {
                            emit_comment_with_todo(src_str, act.a, act.b, em);
                        } else if act.kind != TokenKind::Plain {
                            em.emit(act.a, act.b, act.kind);
                        }
                    }
                }
                return Some(cur);
            }

            PAT_OP_LIT => {
                let s = cm.strings[code[pc] as usize].as_bytes();
                pc += 1;
                let slen = s.len();
                if limit - cur < slen
                    || (slen == 1 && src[cur] != s[0])
                    || (slen > 1 && &src[cur..cur + slen] != s)
                {
                    failed = true;
                } else {
                    cur += slen;
                }
            }

            PAT_OP_LIT_FOLD => {
                let s = cm.strings[code[pc] as usize].as_bytes();
                pc += 1;
                if limit - cur < s.len() || !match_prefix(src, cur, s, true) {
                    failed = true;
                } else {
                    cur += s.len();
                }
            }

            PAT_OP_CLASS => {
                let cc = code[pc];
                let m_idx = code[pc + 1];
                pc += 2;
                if cur >= limit {
                    failed = true;
                } else {
                    let b = src[cur];
                    if (BYTE_CC[b as usize] & cc) == 0
                        && (m_idx == 0xff || !has_bit(&cm.masks[m_idx as usize], b))
                    {
                        failed = true;
                    } else {
                        cur += 1;
                    }
                }
            }

            PAT_OP_NOT_CLASS => {
                let m_idx = code[pc];
                pc += 1;
                if cur >= limit || has_bit(&cm.masks[m_idx as usize], src[cur]) {
                    failed = true;
                } else {
                    cur += 1;
                }
            }

            PAT_OP_SPAN => {
                let cc = code[pc];
                let m_idx = code[pc + 1];
                let min_len = code[pc + 2] as usize;
                let max_len = code[pc + 3] as usize;
                pc += 4;
                let start = cur;
                let end_lim = if max_len > 0 {
                    limit.min(cur + max_len)
                } else {
                    limit
                };
                if m_idx == 0xff {
                    while cur < end_lim && (BYTE_CC[src[cur] as usize] & cc) != 0 {
                        cur += 1;
                    }
                } else if cc == 0 {
                    let m = &cm.masks[m_idx as usize];
                    while cur < end_lim && has_bit(m, src[cur]) {
                        cur += 1;
                    }
                } else {
                    let m = &cm.masks[m_idx as usize];
                    while cur < end_lim
                        && ((BYTE_CC[src[cur] as usize] & cc) != 0 || has_bit(m, src[cur]))
                    {
                        cur += 1;
                    }
                }
                if cur - start < min_len {
                    failed = true;
                }
            }

            PAT_OP_SPAN_NOT => {
                let m = &cm.masks[code[pc] as usize];
                let min_len = code[pc + 1] as usize;
                pc += 2;
                let start = cur;
                while cur < limit && !has_bit(m, src[cur]) {
                    cur += 1;
                }
                if cur - start < min_len {
                    failed = true;
                }
            }

            PAT_OP_ANY_UTF8 => {
                if cur >= limit {
                    failed = true;
                } else {
                    cur = skip_utf8_char(src, cur).min(limit);
                }
            }

            PAT_OP_ASSERT => {
                let kind = code[pc];
                pc += 1;
                let ok = match kind {
                    0 => cur >= limit,
                    1 => cur >= limit || src[cur] == b'\n',
                    2 => cur == 0,
                    3 => cur >= limit || is_word_space(src[cur]),
                    _ => false,
                };
                if !ok {
                    failed = true;
                }
            }

            PAT_OP_CHOICE => {
                let fail_off = u16::from_le_bytes([code[pc], code[pc + 1]]);
                pc += 2;
                if code[pc] == PAT_OP_LIT {
                    let s = cm.strings[code[pc + 1] as usize].as_bytes();
                    if limit - cur < s.len() || (!s.is_empty() && src[cur] != s[0]) {
                        pc = fail_off as usize;
                        continue;
                    }
                }
                if sp < bt.len() {
                    bt[sp] = PatBT {
                        cur: cur as u32,
                        limit: limit as u32,
                        cap_start: cap_start as u32,
                        cap_end: cap_end as u32,
                        fail_pc: fail_off,
                        n_acts: u8::try_from(n_acts).unwrap_or(0),
                    };
                    sp += 1;
                }
            }

            PAT_OP_COMMIT => {
                let jump_off = u16::from_le_bytes([code[pc], code[pc + 1]]) as usize;
                sp = sp.saturating_sub(1);
                pc = jump_off;
            }

            PAT_OP_JUMP => {
                pc = u16::from_le_bytes([code[pc], code[pc + 1]]) as usize;
            }

            PAT_OP_LOOK => {
                let neg = code[pc] != 0;
                let sub_off = u16::from_le_bytes([code[pc + 1], code[pc + 2]]);
                pc += 3;
                let so = sub_off as usize;
                let sub_op = code[so];
                let matched = if sub_op == PAT_OP_CLASS && code[so + 3] == PAT_OP_RET {
                    if cur < limit {
                        let b = src[cur];
                        let cc = code[so + 1];
                        let m_idx = code[so + 2];
                        (BYTE_CC[b as usize] & cc) != 0
                            || (m_idx != 0xff && has_bit(&cm.masks[m_idx as usize], b))
                    } else {
                        false
                    }
                } else if sub_op == PAT_OP_LIT && code[so + 2] == PAT_OP_RET {
                    let s = cm.strings[code[so + 1] as usize].as_bytes();
                    limit - cur >= s.len() && &src[cur..cur + s.len()] == s
                } else {
                    run_pat(
                        src_str, cur, limit, cap_start, cap_end, sub_off, cm, None, None,
                    )
                    .is_some()
                };
                if matched == neg {
                    failed = true;
                }
            }

            PAT_OP_MARK => {
                marks[code[pc] as usize] = cur;
                pc += 1;
            }

            PAT_OP_EMIT => {
                let a = marks[code[pc] as usize];
                let mut b = marks[code[pc + 1] as usize];
                let kind = token_kind(code[pc + 2]);
                let flags = code[pc + 3];
                pc += 4;
                if flags & 2 != 0 {
                    b = trim_right_hspace(src, a, b);
                    if b <= a {
                        failed = true;
                    }
                }
                if !failed
                    && let Some(act_buf) = acts.as_deref_mut()
                    && n_acts < act_buf.len()
                {
                    act_buf[n_acts] = PatAction {
                        a,
                        b,
                        kind,
                        todo: flags & 1 != 0,
                        ..PatAction::default()
                    };
                    n_acts += 1;
                }
            }

            PAT_OP_EMIT_TABLE => {
                let a = marks[code[pc] as usize];
                let mut b = marks[code[pc + 1] as usize];
                let la = marks[code[pc + 2] as usize];
                let mut lb = marks[code[pc + 3] as usize];
                let t_idx = code[pc + 4] as usize;
                let fb = token_kind(code[pc + 5]);
                let flags = code[pc + 6];
                pc += 7;
                if flags & 1 != 0 {
                    b = trim_right_hspace(src, a, b);
                    lb = trim_right_hspace(src, la, lb);
                    if b <= a {
                        failed = true;
                    }
                }
                if !failed {
                    let mut k = cm.tables[t_idx].lookup_bytes(&src[la..lb]);
                    if k == TokenKind::Plain {
                        if flags & 2 != 0 {
                            failed = true;
                        } else {
                            k = fb;
                        }
                    }
                    if !failed
                        && let Some(act_buf) = acts.as_deref_mut()
                        && n_acts < act_buf.len()
                    {
                        act_buf[n_acts] = PatAction {
                            a,
                            b,
                            kind: k,
                            ..PatAction::default()
                        };
                        n_acts += 1;
                    }
                }
            }

            PAT_OP_EMBED => {
                let a = marks[code[pc] as usize];
                let b = marks[code[pc + 1] as usize];
                let mode = code[pc + 2];
                let arg1 = code[pc + 3];
                let arg2 = code[pc + 4];
                pc += 5;
                if let Some(act_buf) = acts.as_deref_mut()
                    && n_acts < act_buf.len()
                {
                    act_buf[n_acts] = PatAction {
                        a,
                        b,
                        mode,
                        arg1,
                        arg2,
                        is_embed: true,
                        ..PatAction::default()
                    };
                    n_acts += 1;
                }
            }

            PAT_OP_BALANCED => {
                let open_b = code[pc];
                let close_b = code[pc + 1];
                let flags = code[pc + 2];
                pc += 3;
                let stop_mask = if flags & 4 != 0 {
                    let m = &cm.masks[code[pc] as usize];
                    pc += 1;
                    Some(m)
                } else {
                    None
                };
                let inner_slot = code[pc] as usize;
                let outer_slot = code[pc + 1] as usize;
                pc += 2;
                if flags & 2 != 0 {
                    let mut depth = 1usize;
                    let mut hit_stop = false;
                    while cur < limit && depth > 0 {
                        let next = skip_code_non_text(src, cur, limit);
                        if next != cur {
                            cur = next;
                            continue;
                        }
                        let ch = src[cur];
                        if let Some(sm) = stop_mask
                            && has_bit(sm, ch)
                        {
                            hit_stop = true;
                            break;
                        }
                        if ch == open_b {
                            depth += 1;
                        } else if ch == close_b
                            && (close_b != b'>' || cur == 0 || src[cur - 1] != b'=')
                        {
                            depth -= 1;
                        }
                        cur += 1;
                    }
                    if hit_stop || depth != 0 {
                        failed = true;
                    } else {
                        marks[inner_slot] = cur - 1;
                        marks[outer_slot] = cur;
                    }
                } else {
                    let mut c = Cursor {
                        src: &src_str[..limit],
                        pos: cur,
                    };
                    let closed = c.scan_balanced(open_b, close_b, flags & 1 != 0);
                    cur = c.pos;
                    marks[inner_slot] = if closed { cur - 1 } else { cur };
                    marks[outer_slot] = cur;
                }
            }

            PAT_OP_UNTIL => {
                let close_str = cm.strings[code[pc] as usize].as_bytes();
                let flags = code[pc + 1];
                pc += 2;
                let fb_str = if flags & 8 != 0 {
                    let s = cm.strings[code[pc] as usize].as_bytes();
                    pc += 1;
                    s
                } else {
                    b""
                };
                let end_slot = code[pc] as usize;
                pc += 1;
                if let Some(mut idx) =
                    find_until(src, cur, limit, close_str, flags & 1 != 0, flags & 2 != 0)
                {
                    if flags & 4 != 0 {
                        idx += close_str.len();
                    }
                    marks[end_slot] = idx;
                    cur = idx;
                } else {
                    let end = if !fb_str.is_empty() {
                        find_bytes(&src[cur..limit], fb_str)
                            .map(|idx| cur + idx)
                            .unwrap_or(limit)
                    } else {
                        limit
                    };
                    marks[end_slot] = end;
                    cur = end;
                }
            }

            PAT_OP_CAP_RUN => {
                let mode = code[pc];
                let m = &cm.masks[code[pc + 1] as usize];
                let min_len = code[pc + 2] as usize;
                let max_len = code[pc + 3] as usize;
                pc += 4;
                let start = cur;
                let end_lim = if max_len > 0 {
                    limit.min(cur + max_len)
                } else {
                    limit
                };
                if mode == 0 {
                    if cur < end_lim && has_bit(m, src[cur]) {
                        let ch = src[cur];
                        while cur < end_lim && src[cur] == ch {
                            cur += 1;
                        }
                    }
                } else {
                    while cur < end_lim && !has_bit(m, src[cur]) {
                        cur += 1;
                    }
                }
                if cur - start < min_len {
                    failed = true;
                } else {
                    cap_start = start;
                    cap_end = cur;
                }
            }

            PAT_OP_SCAN_CAP_CLOSE => {
                let mode = code[pc];
                let arg0 = code[pc + 1];
                let arg1 = code[pc + 2];
                let body_end_slot = code[pc + 3] as usize;
                let close_end_slot = code[pc + 4] as usize;
                pc += 5;
                let cap_str = &src[cap_start..cap_end];
                let cap_len = cap_end - cap_start;
                match mode {
                    0 => {
                        let max_lead = arg0 as usize;
                        let cap_ch = src[cap_start];
                        let mut pos = cur;
                        let mut body_end = limit;
                        let mut close_end = limit;
                        while pos < limit {
                            let le = find_nl(src, pos, limit);
                            let mut j = pos;
                            while j < le && j < pos + max_lead && src[j] == b' ' {
                                j += 1;
                            }
                            let mut cnt = 0usize;
                            while j + cnt < le && src[j + cnt] == cap_ch {
                                cnt += 1;
                            }
                            if cnt >= cap_len {
                                let mut rest = j + cnt;
                                while rest < le && matches!(src[rest], b' ' | b'\t' | b'\r') {
                                    rest += 1;
                                }
                                if rest == le {
                                    body_end = pos;
                                    close_end = le;
                                    break;
                                }
                            }
                            if le == limit {
                                break;
                            }
                            pos = le + 1;
                        }
                        marks[body_end_slot] = body_end;
                        marks[close_end_slot] = close_end;
                        cur = close_end;
                    }
                    1 => {
                        let pre_b = arg0;
                        let post_b = arg1;
                        let need_post = usize::from(post_b != 0);
                        let mut body_end = limit;
                        let mut close_end = limit;
                        let mut pos = cur;
                        while pos < limit {
                            let Some(rel) = find_byte(&src[pos..limit], pre_b) else {
                                break;
                            };
                            let q_pos = pos + rel + 1;
                            if q_pos + cap_len + need_post <= limit
                                && &src[q_pos..q_pos + cap_len] == cap_str
                                && (need_post == 0 || src[q_pos + cap_len] == post_b)
                            {
                                body_end = pos + rel;
                                close_end = q_pos + cap_len + need_post;
                                break;
                            }
                            pos = q_pos;
                        }
                        marks[body_end_slot] = body_end;
                        marks[close_end_slot] = close_end;
                        cur = close_end;
                    }
                    2 => {
                        let le = find_nl(src, cur, limit);
                        if let Some(idx) = find_bytes(&src[cur..le], cap_str) {
                            let end = cur + idx + cap_len;
                            marks[body_end_slot] = end;
                            marks[close_end_slot] = end;
                            cur = end;
                        } else if cur < le {
                            marks[body_end_slot] = le;
                            marks[close_end_slot] = le;
                            cur = le;
                        } else {
                            marks[body_end_slot] = marks[0];
                            marks[close_end_slot] = cur;
                        }
                    }
                    _ => {
                        let strip_b = arg0;
                        let mut body_end = limit;
                        let mut close_end = limit;
                        let mut pos = cur;
                        while pos < limit {
                            let le = find_nl(src, pos, limit);
                            let mut j = pos;
                            if strip_b != 0 {
                                while j < le && src[j] == strip_b {
                                    j += 1;
                                }
                            }
                            let mut content_end = le;
                            if content_end > j && src[content_end - 1] == b'\r' {
                                content_end -= 1;
                            }
                            if content_end - j == cap_len && &src[j..content_end] == cap_str {
                                body_end = pos;
                                close_end = le;
                                break;
                            }
                            if le == limit {
                                break;
                            }
                            pos = le + 1;
                        }
                        marks[body_end_slot] = body_end;
                        marks[close_end_slot] = close_end;
                        cur = close_end;
                    }
                }
            }

            PAT_OP_LINE_CONT_LIMIT => {
                let cont_b = code[pc];
                pc += 1;
                let mut end = find_nl(src, cur, limit);
                while end < limit && end > cur && src[end - 1] == cont_b {
                    end = find_nl(src, end + 1, limit);
                }
                limit = end;
            }

            PAT_OP_SET_LIMIT => {
                let max_bytes = u16::from_le_bytes([code[pc], code[pc + 1]]) as usize;
                pc += 2;
                if cur + max_bytes < limit {
                    limit = cur + max_bytes;
                }
            }

            PAT_OP_TABLE_HAS => {
                let t_idx = code[pc] as usize;
                let a = marks[code[pc + 1] as usize];
                let b = marks[code[pc + 2] as usize];
                pc += 3;
                if cm.tables[t_idx].lookup_bytes(&src[a..b]) == TokenKind::Plain {
                    failed = true;
                }
            }

            PAT_OP_STD_NUM => {
                if cur >= limit
                    || (!is_digit(src[cur])
                        && (src[cur] != b'.' || cur + 1 >= limit || !is_digit(src[cur + 1])))
                {
                    failed = true;
                } else {
                    cur = scan_number(src_str, cur).min(limit);
                }
            }

            PAT_OP_SCAN_ESCAPE => {
                if cur >= limit {
                    failed = true;
                } else {
                    cur = scan_escape(src_str, cur).min(limit);
                }
            }

            PAT_OP_SKIP_TO_LIMIT => cur = limit,

            PAT_OP_SCAN_INDENT_BLOCK => {
                let start_slot = code[pc] as usize;
                let end_slot = code[pc + 1] as usize;
                pc += 2;
                let mut hdr_end = cur;
                if hdr_end > 0 && src[hdr_end - 1] == b'\n' {
                    hdr_end -= 1;
                }
                let mut hdr_start = hdr_end;
                while hdr_start > 0 && src[hdr_start - 1] != b'\n' {
                    hdr_start -= 1;
                }
                let mut parent_indent = 0usize;
                while hdr_start + parent_indent < hdr_end && src[hdr_start + parent_indent] == b' '
                {
                    parent_indent += 1;
                }
                while hdr_start + parent_indent + 1 < hdr_end
                    && src[hdr_start + parent_indent] == b'-'
                    && src[hdr_start + parent_indent + 1] == b' '
                {
                    let mut q = hdr_start + parent_indent + 1;
                    while q < hdr_end && src[q] == b' ' {
                        q += 1;
                    }
                    if q < hdr_end && src[q] != b'|' && src[q] != b'>' {
                        parent_indent = q - hdr_start;
                    } else {
                        break;
                    }
                }
                let mut min_indent: Option<usize> = if cap_end == cap_start + 1
                    && src[cap_start].is_ascii_digit()
                    && src[cap_start] != b'0'
                {
                    Some(parent_indent + (src[cap_start] - b'0') as usize)
                } else {
                    None
                };
                let mut first_start: Option<usize> = None;
                let mut last_content_end = cur;
                let mut pos = cur;
                while pos < limit {
                    let le = find_nl(src, pos, limit);
                    let mut indent = 0usize;
                    while pos + indent < le && src[pos + indent] == b' ' {
                        indent += 1;
                    }
                    let mut k = pos + indent;
                    while k < le && matches!(src[k], b' ' | b'\t' | b'\r') {
                        k += 1;
                    }
                    if k == le {
                        if le == limit {
                            break;
                        }
                        pos = le + 1;
                        continue;
                    }
                    let req = match min_indent {
                        Some(v) => v,
                        None => {
                            if indent <= parent_indent {
                                break;
                            }
                            min_indent = Some(indent);
                            indent
                        }
                    };
                    if indent < req {
                        break;
                    }
                    let mut content_end = le;
                    if content_end > pos && src[content_end - 1] == b'\r' {
                        content_end -= 1;
                    }
                    if first_start.is_none() {
                        first_start = Some(pos + indent);
                    }
                    last_content_end = content_end;
                    if le == limit {
                        break;
                    }
                    pos = le + 1;
                }
                if let Some(fs) = first_start {
                    marks[start_slot] = fs;
                    marks[end_slot] = last_content_end;
                    cur = last_content_end;
                } else {
                    marks[start_slot] = cur;
                    marks[end_slot] = cur;
                }
            }

            _ => return None,
        }

        if failed {
            if sp == 0 {
                return None;
            }
            sp -= 1;
            let f = bt[sp];
            cur = f.cur as usize;
            limit = f.limit as usize;
            cap_start = f.cap_start as usize;
            cap_end = f.cap_end as usize;
            pc = f.fail_pc as usize;
            n_acts = f.n_acts as usize;
        }
    }
}
