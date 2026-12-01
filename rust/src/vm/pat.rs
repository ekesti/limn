use super::{
    BitMask, CompiledVM, PAT_OP_ANY_UTF8, PAT_OP_ASSERT, PAT_OP_BALANCED, PAT_OP_CHOICE,
    PAT_OP_CLASS, PAT_OP_COMMIT, PAT_OP_EMBED, PAT_OP_EMIT, PAT_OP_EMIT_TABLE, PAT_OP_JUMP,
    PAT_OP_LIT, PAT_OP_LIT_FOLD, PAT_OP_LOOK, PAT_OP_MARK, PAT_OP_RET, PAT_OP_SCAN_DELIM_CLOSE,
    PAT_OP_SCAN_ESCAPE, PAT_OP_SCAN_FENCE_CLOSE, PAT_OP_SCAN_INDENT_BLOCK,
    PAT_OP_SCAN_INLINE_CLOSE, PAT_OP_SCAN_LINE_CLOSE, PAT_OP_SET_LIMIT, PAT_OP_SPAN,
    PAT_OP_STD_NUM, PAT_OP_UNTIL, find_nl, has_bit, is_word_space, match_prefix, skip_utf8_char,
    token_kind,
};
use crate::cursor::{
    emit_span_with_table, find_byte, find_bytes, is_digit, scan_escape, scan_number,
};
use crate::{Emitter, TokenKind};

const ACT_FLAG_EMBED: u8 = 1 << 0;
const ACT_FLAG_WORD_TABLE: u8 = 1 << 1;

#[derive(Clone, Copy, Default)]
pub(super) struct PatAction {
    a: u32,
    b: u32,
    kind: TokenKind,
    mode: u8,
    arg1: u8,
    arg2: u8,
    flags: u8,
}

#[derive(Clone, Copy, Default)]
struct PatBT {
    cur: u32,
    limit: u32,
    fail_pc: u16,
    n_acts: u8,
}

#[derive(Default)]
pub(super) struct PatScratch {
    bt: [PatBT; 32],
    acts: [PatAction; 16],
}

#[inline]
pub(super) fn eval_word_check(
    src_str: &str,
    end: usize,
    chk: &super::VMWordCheck,
    cm: &CompiledVM,
    ps: &mut PatScratch,
) -> Option<usize> {
    let src = src_str.as_bytes();
    let p = if chk.consume || chk.no_space {
        end
    } else {
        super::skip_hspace(src, end)
    };
    if p < src.len() {
        if !has_bit(&chk.guard, src[p]) {
            return None;
        }
    } else if !has_bit(&chk.guard, b'\n') {
        return None;
    }
    let pat_end = run_pat(src_str, p, src.len(), chk.pat_off, cm, None, ps, 0)?;
    Some(if chk.consume { pat_end } else { end })
}

fn find_until(
    src: &[u8],
    cur: usize,
    limit: usize,
    close_str: &[u8],
    fold: bool,
    after_mask: Option<&BitMask>,
) -> Option<usize> {
    let clen = close_str.len();
    if clen == 0 || limit - cur < clen {
        return None;
    }
    if !fold && after_mask.is_none() {
        return find_bytes(&src[cur..limit], close_str).map(|idx| cur + idx);
    }
    let end = limit - clen;
    let c0 = close_str[0];
    let fold_first = fold && c0.is_ascii_alphabetic();
    if !fold_first {
        let mut i = cur;
        while i <= end {
            let idx = find_byte(&src[i..=end], c0)?;
            i += idx;
            if match_prefix(src, i, close_str, fold)
                && after_mask.is_none_or(|m| i + clen >= limit || has_bit(m, src[i + clen]))
            {
                return Some(i);
            }
            i += 1;
        }
        return None;
    }
    let c0lo = c0 | 0x20;
    for i in cur..=end {
        if (src[i] | 0x20) != c0lo {
            continue;
        }
        if !match_prefix(src, i, close_str, true) {
            continue;
        }
        if after_mask.is_none_or(|m| i + clen >= limit || has_bit(m, src[i + clen])) {
            return Some(i);
        }
    }
    None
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
    start_off: u16,
    cm: &CompiledVM,
    mut e: Option<&mut Emitter<'_>>,
    ps: &mut PatScratch,
    bt_base: usize,
) -> Option<usize> {
    let src = src_str.as_bytes();
    let code = cm.pat_code;
    let mut pc = start_off as usize;
    let mut cur = start_pos;
    let mut marks = [0usize; 16];
    let mut n_acts = 0usize;
    let mut sp = bt_base;

    loop {
        let op = code[pc];
        pc += 1;
        let mut failed = false;

        match op {
            PAT_OP_RET => {
                if let Some(em) = e.as_deref_mut() {
                    let act_buf = &mut ps.acts;
                    for i in 1..n_acts {
                        if act_buf[i - 1].a <= act_buf[i].a {
                            continue;
                        }
                        let act = act_buf[i];
                        let mut j = i;
                        while j > 0 && act_buf[j - 1].a > act.a {
                            act_buf[j] = act_buf[j - 1];
                            j -= 1;
                        }
                        act_buf[j] = act;
                    }
                    for act in &act_buf[..n_acts] {
                        let (a, b) = (act.a as usize, act.b as usize);
                        if b <= a {
                            continue;
                        }
                        if act.flags & ACT_FLAG_EMBED != 0 {
                            match act.mode {
                                0 => {
                                    em.embed(
                                        src_str,
                                        a,
                                        b,
                                        Some(cm.embeds[act.arg1 as usize]()),
                                        token_kind(act.arg2),
                                    );
                                }
                                1 => {
                                    let g = em.lookup(cm.strings[act.arg1 as usize]);
                                    em.embed(src_str, a, b, g, TokenKind::Plain);
                                }
                                2 => {
                                    let lang =
                                        &src[marks[act.arg1 as usize]..marks[act.arg2 as usize]];
                                    if let Ok(lang_str) = std::str::from_utf8(lang)
                                        && !lang_str.is_empty()
                                    {
                                        let g = em.lookup(lang_str);
                                        em.embed(src_str, a, b, g, TokenKind::Plain);
                                    } else {
                                        em.emit(a, b, TokenKind::Plain);
                                    }
                                }
                                _ => {}
                            }
                        } else if act.flags & ACT_FLAG_WORD_TABLE != 0 {
                            emit_span_with_table(
                                src_str,
                                a,
                                b,
                                act.kind,
                                &cm.tables[act.arg1 as usize],
                                em,
                            );
                        } else if act.kind != TokenKind::Plain {
                            em.emit(a, b, act.kind);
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
                if !match_prefix(&src[..limit], cur, s, true) {
                    failed = true;
                } else {
                    cur += s.len();
                }
            }

            PAT_OP_CLASS => {
                let m_idx = code[pc] as usize;
                pc += 1;
                if cur >= limit || !has_bit(&cm.masks[m_idx], src[cur]) {
                    failed = true;
                } else {
                    cur += 1;
                }
            }

            PAT_OP_SPAN => {
                let m = &cm.masks[code[pc] as usize];
                let min_len = code[pc + 1] as usize;
                let max_len = code[pc + 2] as usize;
                pc += 3;
                let start = cur;
                let end_lim = if max_len > 0 {
                    limit.min(cur + max_len)
                } else {
                    limit
                };
                while cur < end_lim && has_bit(m, src[cur]) {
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
                if sp < ps.bt.len() {
                    ps.bt[sp] = PatBT {
                        cur: cur as u32,
                        limit: limit as u32,
                        fail_pc: fail_off,
                        n_acts: n_acts as u8,
                    };
                    sp += 1;
                }
            }

            PAT_OP_COMMIT => {
                let jump_off = u16::from_le_bytes([code[pc], code[pc + 1]]) as usize;
                if sp > bt_base {
                    sp -= 1;
                }
                pc = jump_off;
            }

            PAT_OP_JUMP => {
                pc = u16::from_le_bytes([code[pc], code[pc + 1]]) as usize;
            }

            PAT_OP_LOOK => {
                let neg = code[pc] != 0;
                let sub_off = u16::from_le_bytes([code[pc + 1], code[pc + 2]]);
                pc += 3;
                let sub_i = sub_off as usize;
                let sub_op = code[sub_i];
                let matched = if sub_op == PAT_OP_CLASS && code[sub_i + 2] == PAT_OP_RET {
                    cur < limit && has_bit(&cm.masks[code[sub_i + 1] as usize], src[cur])
                } else if sub_op == PAT_OP_LIT && code[sub_i + 2] == PAT_OP_RET {
                    let s = cm.strings[code[sub_i + 1] as usize].as_bytes();
                    let slen = s.len();
                    limit - cur >= slen
                        && ((slen == 1 && src[cur] == s[0])
                            || (slen > 1 && &src[cur..cur + slen] == s))
                } else {
                    run_pat(src_str, cur, limit, sub_off, cm, None, ps, sp).is_some()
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
                let mut t_idx = 0u8;
                if flags & 1 != 0 {
                    t_idx = code[pc];
                    pc += 1;
                }
                if flags & 2 != 0 {
                    b = trim_right_hspace(src, a, b);
                    if b <= a {
                        failed = true;
                    }
                }
                if !failed && e.is_some() && n_acts < ps.acts.len() {
                    ps.acts[n_acts] = PatAction {
                        a: a as u32,
                        b: b as u32,
                        kind,
                        arg1: t_idx,
                        flags: if flags & 1 != 0 {
                            ACT_FLAG_WORD_TABLE
                        } else {
                            0
                        },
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
                    if !failed && e.is_some() && n_acts < ps.acts.len() {
                        ps.acts[n_acts] = PatAction {
                            a: a as u32,
                            b: b as u32,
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
                if e.is_some() && n_acts < ps.acts.len() {
                    ps.acts[n_acts] = PatAction {
                        a: a as u32,
                        b: b as u32,
                        mode,
                        arg1,
                        arg2,
                        flags: ACT_FLAG_EMBED,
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
                let require_close = flags & 1 != 0;
                let stop_mask = if flags & 2 != 0 {
                    let m = cm.masks[code[pc] as usize];
                    pc += 1;
                    Some(m)
                } else {
                    None
                };
                let skip = if flags & 4 != 0 {
                    let guard = cm.masks[code[pc] as usize];
                    let off = u16::from_le_bytes([code[pc + 1], code[pc + 2]]);
                    pc += 3;
                    Some((guard, off))
                } else {
                    None
                };
                let inner_slot = code[pc] as usize;
                let outer_slot = code[pc + 1] as usize;
                pc += 2;
                let mut depth = 1usize;
                let mut hit_stop = false;
                while cur < limit && depth > 0 {
                    let ch = src[cur];
                    if let Some((guard, off)) = &skip
                        && has_bit(guard, ch)
                        && let Some(next) = run_pat(src_str, cur, limit, *off, cm, None, ps, sp)
                        && next > cur
                    {
                        cur = next;
                        continue;
                    }
                    if let Some(sm) = &stop_mask
                        && has_bit(sm, ch)
                    {
                        hit_stop = true;
                        break;
                    }
                    if ch == open_b {
                        depth += 1;
                    } else if ch == close_b {
                        depth -= 1;
                    }
                    cur += 1;
                }
                if depth == 0 {
                    marks[inner_slot] = cur - 1;
                    marks[outer_slot] = cur;
                } else if require_close || hit_stop {
                    failed = true;
                } else {
                    marks[inner_slot] = cur;
                    marks[outer_slot] = cur;
                }
            }

            PAT_OP_UNTIL => {
                let close_str = cm.strings[code[pc] as usize].as_bytes();
                let flags = code[pc + 1];
                pc += 2;
                let after_mask = if flags & 2 != 0 {
                    let m = &cm.masks[code[pc] as usize];
                    pc += 1;
                    Some(m)
                } else {
                    None
                };
                let end_slot = code[pc] as usize;
                pc += 1;
                if let Some(mut idx) =
                    find_until(src, cur, limit, close_str, flags & 1 != 0, after_mask)
                {
                    if flags & 4 != 0 {
                        idx += close_str.len();
                    }
                    marks[end_slot] = idx;
                    cur = idx;
                } else {
                    marks[end_slot] = limit;
                    cur = limit;
                }
            }

            PAT_OP_SCAN_FENCE_CLOSE => {
                let cap_start = marks[code[pc] as usize];
                let cap_end = marks[code[pc + 1] as usize];
                let max_lead = code[pc + 2] as usize;
                let body_end_slot = code[pc + 3] as usize;
                let close_end_slot = code[pc + 4] as usize;
                pc += 5;
                let cap_len = cap_end - cap_start;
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

            PAT_OP_SCAN_DELIM_CLOSE => {
                let cap_start = marks[code[pc] as usize];
                let cap_end = marks[code[pc + 1] as usize];
                let pre_str = cm.strings[code[pc + 2] as usize].as_bytes();
                let post_b = code[pc + 3];
                let body_end_slot = code[pc + 4] as usize;
                let close_end_slot = code[pc + 5] as usize;
                pc += 6;
                let cap_str = &src[cap_start..cap_end];
                let cap_len = cap_end - cap_start;
                let pre_len = pre_str.len();
                let need_post = usize::from(post_b != 0);
                let mut body_end = limit;
                let mut close_end = limit;
                let mut pos = cur;
                while pos < limit {
                    let Some(rel) = find_bytes(&src[pos..limit], pre_str) else {
                        break;
                    };
                    let q_pos = pos + rel + pre_len;
                    if q_pos + cap_len + need_post <= limit
                        && &src[q_pos..q_pos + cap_len] == cap_str
                        && (need_post == 0 || src[q_pos + cap_len] == post_b)
                    {
                        body_end = pos + rel;
                        close_end = q_pos + cap_len + need_post;
                        break;
                    }
                    pos += rel + 1;
                }
                marks[body_end_slot] = body_end;
                marks[close_end_slot] = close_end;
                cur = close_end;
            }

            PAT_OP_SCAN_INLINE_CLOSE => {
                let cap_start = marks[code[pc] as usize];
                let cap_end = marks[code[pc + 1] as usize];
                let body_end_slot = code[pc + 2] as usize;
                let close_end_slot = code[pc + 3] as usize;
                pc += 4;
                let cap_str = &src[cap_start..cap_end];
                let cap_len = cap_end - cap_start;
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
                    marks[body_end_slot] = cap_start;
                    marks[close_end_slot] = cur;
                }
            }

            PAT_OP_SCAN_LINE_CLOSE => {
                let cap_start = marks[code[pc] as usize];
                let cap_end = marks[code[pc + 1] as usize];
                let flags = code[pc + 2];
                let body_end_slot = code[pc + 3] as usize;
                let close_end_slot = code[pc + 4] as usize;
                pc += 5;
                let cap_str = &src[cap_start..cap_end];
                let cap_len = cap_end - cap_start;
                let strip_space = (flags & 1) != 0;
                let strip_tab = (flags & 2) != 0;
                let allow_trail = (flags & 4) != 0;
                let mut body_end = limit;
                let mut close_end = limit;
                let mut pos = cur;
                while pos < limit {
                    let le = find_nl(src, pos, limit);
                    let mut j = pos;
                    if strip_space || strip_tab {
                        while j < le
                            && ((strip_space && src[j] == b' ') || (strip_tab && src[j] == b'\t'))
                        {
                            j += 1;
                        }
                    }
                    let mut content_end = le;
                    if content_end > j && src[content_end - 1] == b'\r' {
                        content_end -= 1;
                    }
                    if allow_trail {
                        if content_end - j >= cap_len && &src[j..j + cap_len] == cap_str {
                            let after = j + cap_len;
                            let is_word = after < content_end && {
                                let b = src[after];
                                b.is_ascii_alphanumeric() || b == b'_' || b >= 0x80
                            };
                            if !is_word {
                                body_end = pos;
                                close_end = if after == content_end { le } else { after };
                                break;
                            }
                        }
                    } else if content_end - j == cap_len && &src[j..content_end] == cap_str {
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

            PAT_OP_SCAN_INDENT_BLOCK => {
                let block_start = marks[code[pc] as usize];
                let id_a = code[pc + 1];
                let id_b = code[pc + 2];
                let prefix_b = code[pc + 3];
                let start_slot = code[pc + 4] as usize;
                let end_slot = code[pc + 5] as usize;
                pc += 6;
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
                if prefix_b != 0 {
                    while hdr_start + parent_indent + 1 < block_start
                        && src[hdr_start + parent_indent] == prefix_b
                        && src[hdr_start + parent_indent + 1] == b' '
                    {
                        let mut q = hdr_start + parent_indent + 1;
                        while q < block_start && src[q] == b' ' {
                            q += 1;
                        }
                        if q < block_start {
                            parent_indent = q - hdr_start;
                        } else {
                            break;
                        }
                    }
                }
                let mut min_indent: Option<usize> = if id_a != 0xff && id_b != 0xff {
                    let cs = marks[id_a as usize];
                    let ce = marks[id_b as usize];
                    if ce == cs + 1 && src[cs].is_ascii_digit() && src[cs] != b'0' {
                        Some(parent_indent + (src[cs] - b'0') as usize)
                    } else {
                        None
                    }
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
                    let mut ws_end = pos + indent;
                    while ws_end < le && matches!(src[ws_end], b' ' | b'\t' | b'\r') {
                        ws_end += 1;
                    }
                    if ws_end == le {
                        if le == limit {
                            break;
                        }
                        pos = le + 1;
                        continue;
                    }
                    match min_indent {
                        None => {
                            if indent <= parent_indent {
                                break;
                            }
                            min_indent = Some(indent);
                        }
                        Some(mi) if indent < mi => break,
                        _ => {}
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

            PAT_OP_SET_LIMIT => {
                let max_bytes = u16::from_le_bytes([code[pc], code[pc + 1]]) as usize;
                pc += 2;
                if cur + max_bytes < limit {
                    limit = cur + max_bytes;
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

            _ => failed = true,
        }

        if failed {
            if sp == bt_base {
                return None;
            }
            sp -= 1;
            let f = ps.bt[sp];
            cur = f.cur as usize;
            limit = f.limit as usize;
            pc = f.fail_pc as usize;
            n_acts = f.n_acts as usize;
        }
    }
}
