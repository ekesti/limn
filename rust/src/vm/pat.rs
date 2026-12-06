use super::scan::{apply_trans_to_vec, scan_vm_mode};
use super::{
    BitMask, CompiledVM, EF_CLOSE_KIND_SHIFT, EF_MODE_MASK, EF_TRACKED, LCF_ALLOW_TRAIL,
    LCF_FENCE_REPEAT, LCF_STRIP_SPACE, LCF_STRIP_TAB, NO_MASK, PAT_OP_ANY_UTF8, PAT_OP_ASSERT,
    PAT_OP_BALANCED, PAT_OP_BYTE, PAT_OP_CHOICE8, PAT_OP_CHOICE16, PAT_OP_CLASS, PAT_OP_COMMIT8,
    PAT_OP_COMMIT16, PAT_OP_EMBED, PAT_OP_EMIT_CUR, PAT_OP_EMIT_SPAN, PAT_OP_EMIT_TABLE,
    PAT_OP_LIT, PAT_OP_LIT_FOLD, PAT_OP_LOOK, PAT_OP_MARK, PAT_OP_RET, PAT_OP_SCAN_DELIM_CLOSE,
    PAT_OP_SCAN_ESCAPE, PAT_OP_SCAN_INDENT_BLOCK, PAT_OP_SCAN_LINE_CLOSE, PAT_OP_SET_LIMIT,
    PAT_OP_SPAN_RANGE, PAT_OP_SPAN0, PAT_OP_SPAN1, PAT_OP_STD_NUM, PAT_OP_UNTIL, VMTrans, find_nl,
    has_bit, is_word_space, match_prefix, skip_utf8_char,
};
use crate::cursor::{find_byte, find_bytes, is_digit, scan_escape, scan_number};
use crate::engine::{CloseCond, EmbedFrame, EmbedTarget};
use crate::{Emitter, TokenKind};

#[derive(Clone, Copy, Default)]
struct PatAction {
    a: u32,
    b: u32,
    kind: TokenKind,
    embed_flags: u8,
    arg1: u8,
    arg2: u8,
    is_embed: bool,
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

#[allow(clippy::too_many_arguments)]
pub(super) fn dispatch_embed(
    src_str: &str,
    a: usize,
    b: usize,
    mode: u8,
    arg1: u8,
    arg2: u8,
    lang_opt: Option<&str>,
    resumed: bool,
    frame: Option<EmbedFrame>,
    cm: &CompiledVM,
    e: &mut Emitter<'_>,
) {
    match mode {
        0 => {
            let g = cm.embeds.get(arg1 as usize).map(|f| f());
            e.embed_opt(
                src_str,
                a,
                b,
                TokenKind::from_u8(arg2),
                resumed,
                frame,
                g.map(|gr| move |sub: &str, child: &mut Emitter<'_>| gr.scan_into(sub, child)),
            );
        }
        1 | 2 => {
            let Some(lang_str) = lang_opt else {
                e.emit(a, b, TokenKind::Plain);
                return;
            };
            let g = e.lookup(lang_str);
            let fb = if mode == 1 {
                TokenKind::from_u8(arg2)
            } else {
                TokenKind::Plain
            };
            e.embed_opt(
                src_str,
                a,
                b,
                fb,
                resumed,
                g.and(frame),
                g.map(|gr| move |sub: &str, child: &mut Emitter<'_>| gr.scan_into(sub, child)),
            );
        }
        3 => e.embed_opt(
            src_str,
            a,
            b,
            TokenKind::from_u8(arg2),
            resumed,
            frame,
            Some(|sub: &str, child: &mut Emitter<'_>| scan_vm_mode(sub, cm, arg1, child)),
        ),
        _ => {}
    }
}

#[inline(never)]
#[allow(clippy::too_many_arguments)]
fn flush_pat_actions(
    src_str: &str,
    marks: &[u32; 16],
    acts: &mut [PatAction],
    last_close: &mut Option<CloseCond>,
    outer: Option<(u8, &[u8], VMTrans)>,
    cm: &CompiledVM,
    em: &mut Emitter<'_>,
) {
    let src = src_str.as_bytes();
    for i in 1..acts.len() {
        let act = acts[i];
        let mut j = i;
        while j > 0 && acts[j - 1].a > act.a {
            acts[j] = acts[j - 1];
            j -= 1;
        }
        acts[j] = act;
    }
    for &act in acts.iter() {
        if em.stopped() {
            break;
        }
        let (a, b) = (act.a as usize, act.b as usize);
        if b <= a {
            continue;
        }
        if !act.is_embed {
            if act.kind != TokenKind::Plain {
                em.emit(a, b, act.kind);
            }
            continue;
        }
        let mode = act.embed_flags & EF_MODE_MASK;
        let lang_opt = match mode {
            1 => Some(cm.strings[act.arg1 as usize]),
            2 => std::str::from_utf8(
                &src[marks[act.arg1 as usize] as usize..marks[act.arg2 as usize] as usize],
            )
            .ok()
            .filter(|s| !s.is_empty()),
            _ => None,
        };
        let frame = if act.embed_flags & EF_TRACKED != 0
            && let Some((om, os, tr)) = outer
            && let Some(mut close) = last_close.take()
        {
            if let CloseCond::LineDelim {
                ref mut close_kind, ..
            } = close
            {
                *close_kind = TokenKind::from_u8(act.embed_flags >> EF_CLOSE_KIND_SHIFT);
            }
            let target = match mode {
                0 => Some(EmbedTarget::Direct {
                    embed_idx: act.arg1,
                    fallback: TokenKind::from_u8(act.arg2),
                }),
                1 | 2 => lang_opt.map(|s| EmbedTarget::Lookup {
                    lang: s.into(),
                    fallback: TokenKind::Plain,
                }),
                3 => Some(EmbedTarget::SelfMode {
                    start_mode: act.arg1,
                    fallback: TokenKind::from_u8(act.arg2),
                }),
                _ => None,
            };
            target.map(|target| {
                let (outer_mode, outer_stack) = apply_trans_to_vec(om, os, tr);
                EmbedFrame {
                    outer_mode,
                    outer_stack,
                    close,
                    target,
                }
            })
        } else {
            None
        };
        dispatch_embed(
            src_str, a, b, mode, act.arg1, act.arg2, lang_opt, false, frame, cm, em,
        );
    }
}

#[inline]
fn trim_right_hspace(src: &[u8], a: usize, mut b: usize) -> usize {
    while b > a && matches!(src[b - 1], b' ' | b'\t' | b'\r') {
        b -= 1;
    }
    b
}

#[inline]
fn strip_cr(src: &[u8], start: usize, end: usize) -> usize {
    if end > start && src[end - 1] == b'\r' {
        end - 1
    } else {
        end
    }
}

#[inline]
fn read_rel_target(code: &[u8], pc: &mut usize, is_16: bool) -> usize {
    let rel = if is_16 {
        let r = i16::from_le_bytes([code[*pc], code[*pc + 1]]) as isize;
        *pc += 2;
        r
    } else {
        let r = code[*pc] as i8 as isize;
        *pc += 1;
        r
    };
    (*pc as isize + rel) as usize
}

pub(super) fn find_until(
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
    let after_ok =
        |i: usize| after_mask.is_none_or(|m| i + clen >= limit || has_bit(m, src[i + clen]));
    if !(fold && c0.is_ascii_alphabetic()) {
        let mut i = cur;
        while i <= end {
            i += find_byte(&src[i..=end], c0)?;
            if match_prefix(src, i, close_str, fold) && after_ok(i) {
                return Some(i);
            }
            i += 1;
        }
        return None;
    }
    let c0lo = c0 | 0x20;
    (cur..=end)
        .find(|&i| (src[i] | 0x20) == c0lo && match_prefix(src, i, close_str, true) && after_ok(i))
}

#[cold]
#[inline(never)]
#[allow(clippy::too_many_arguments)]
fn exec_balanced(
    src_str: &str,
    cur: &mut usize,
    limit: usize,
    code: &[u8],
    pc: &mut usize,
    marks: &mut [u32; 16],
    cm: &CompiledVM,
    ps: &mut PatScratch,
    sp: usize,
) -> bool {
    let src = src_str.as_bytes();
    let (open_b, close_b, flags) = (code[*pc], code[*pc + 1], code[*pc + 2]);
    *pc += 3;
    let stop_mask = (flags & 2 != 0).then(|| {
        let m = &cm.masks[code[*pc] as usize];
        *pc += 1;
        m
    });
    let skip = (flags & 4 != 0).then(|| {
        let res = (
            &cm.masks[code[*pc] as usize],
            u16::from_le_bytes([code[*pc + 1], code[*pc + 2]]),
        );
        *pc += 3;
        res
    });
    let (inner_slot, outer_slot) = (code[*pc] as usize, code[*pc + 1] as usize);
    *pc += 2;

    let mut depth = 1usize;
    let mut hit_stop = false;
    while *cur < limit && depth > 0 {
        let ch = src[*cur];
        if let Some((guard, off)) = skip
            && has_bit(guard, ch)
            && let Some(next) = run_pat::<false>(src_str, *cur, limit, off, cm, None, None, ps, sp)
            && next > *cur
        {
            *cur = next;
            continue;
        }
        if stop_mask.is_some_and(|sm| has_bit(sm, ch)) {
            hit_stop = true;
            break;
        }
        if ch == open_b {
            depth += 1;
        } else if ch == close_b {
            depth -= 1;
        }
        *cur += 1;
    }
    if depth == 0 {
        marks[inner_slot] = (*cur - 1) as u32;
        marks[outer_slot] = *cur as u32;
        true
    } else if flags & 1 != 0 || hit_stop {
        false
    } else {
        marks[inner_slot] = *cur as u32;
        marks[outer_slot] = *cur as u32;
        true
    }
}

#[cold]
#[inline(never)]
#[allow(clippy::too_many_arguments)]
fn scan_delim_close(
    src: &[u8],
    cur: usize,
    limit: usize,
    cap_start: usize,
    cap_end: usize,
    pre_idx: u8,
    post_b: u8,
    flags: u8,
    cm: &CompiledVM,
) -> (usize, usize) {
    let cap_str = &src[cap_start..cap_end];
    let cap_len = cap_end - cap_start;
    if flags & 1 != 0 {
        let le = find_nl(src, cur, limit);
        if let Some(idx) = find_bytes(&src[cur..le], cap_str) {
            let end = cur + idx + cap_len;
            return (end, end);
        }
        return if cur < le { (le, le) } else { (cap_start, cur) };
    }
    let pre_str = cm.strings[pre_idx as usize].as_bytes();
    let need_post = usize::from(post_b != 0);
    let mut pos = cur;
    while let Some(rel) = find_bytes(&src[pos..limit], pre_str) {
        let q_pos = pos + rel + pre_str.len();
        if q_pos + cap_len + need_post <= limit
            && &src[q_pos..q_pos + cap_len] == cap_str
            && (need_post == 0 || src[q_pos + cap_len] == post_b)
        {
            return (pos + rel, q_pos + cap_len + need_post);
        }
        pos += rel + 1;
    }
    (limit, limit)
}

#[cold]
#[inline(never)]
pub(super) fn scan_line_close(
    src: &[u8],
    cur: usize,
    limit: usize,
    cap_str: &[u8],
    flags: u8,
    max_lead: u8,
) -> (usize, usize) {
    let cap_len = cap_str.len();
    if cap_len == 0 {
        return (limit, limit);
    }
    let is_fence = flags & LCF_FENCE_REPEAT != 0;
    let strip_space = flags & LCF_STRIP_SPACE != 0;
    let strip_tab = flags & LCF_STRIP_TAB != 0;
    let allow_trail = flags & LCF_ALLOW_TRAIL != 0;
    let mut pos = cur;
    while pos < limit {
        let le = find_nl(src, pos, limit);
        if is_fence {
            let max_j = le.min(pos + max_lead as usize);
            let mut j = pos;
            while j < max_j && src[j] == b' ' {
                j += 1;
            }
            let mut cnt = 0;
            while j + cnt < le && src[j + cnt] == cap_str[0] {
                cnt += 1;
            }
            if cnt >= cap_len && trim_right_hspace(src, j + cnt, le) == j + cnt {
                return (pos, le);
            }
        } else {
            let mut j = pos;
            if strip_space || strip_tab {
                while j < le && ((strip_space && src[j] == b' ') || (strip_tab && src[j] == b'\t'))
                {
                    j += 1;
                }
            }
            let content_end = strip_cr(src, j, le);
            if allow_trail {
                if content_end - j >= cap_len && &src[j..j + cap_len] == cap_str {
                    let after = j + cap_len;
                    let is_word = after < content_end
                        && (src[after].is_ascii_alphanumeric()
                            || src[after] == b'_'
                            || src[after] >= 0x80);
                    if !is_word {
                        return (pos, if after == content_end { le } else { after });
                    }
                }
            } else if content_end - j == cap_len && &src[j..content_end] == cap_str {
                return (pos, le);
            }
        }
        if le == limit {
            break;
        }
        pos = le + 1;
    }
    (limit, limit)
}

#[cold]
#[inline(never)]
fn scan_indent_block(
    src: &[u8],
    cur: usize,
    limit: usize,
    block_start: usize,
    id_span: Option<(usize, usize)>,
    prefix_b: u8,
) -> (usize, usize) {
    let hdr_end = if cur > 0 && src[cur - 1] == b'\n' {
        cur - 1
    } else {
        cur
    };
    let mut hdr_start = hdr_end;
    while hdr_start > 0 && src[hdr_start - 1] != b'\n' {
        hdr_start -= 1;
    }
    let allow_tab = prefix_b == 0;
    let is_indent = |b: u8| b == b' ' || (allow_tab && b == b'\t');
    let mut parent_indent = src[hdr_start..hdr_end]
        .iter()
        .take_while(|&&b| is_indent(b))
        .count();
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
    let mut min_indent = id_span
        .and_then(|(cs, ce)| {
            (ce == cs + 1 && src[cs].is_ascii_digit() && src[cs] != b'0')
                .then(|| parent_indent + (src[cs] - b'0') as usize)
        })
        .or_else(|| allow_tab.then_some(parent_indent + 1));

    let mut first_start = None;
    let mut last_end = cur;
    let mut pos = cur;
    while pos < limit {
        let le = find_nl(src, pos, limit);
        let indent = src[pos..le].iter().take_while(|&&b| is_indent(b)).count();
        if trim_right_hspace(src, pos + indent, le) == pos + indent {
            if le == limit {
                break;
            }
            pos = le + 1;
            continue;
        }
        match min_indent {
            None if indent <= parent_indent => break,
            None => min_indent = Some(indent),
            Some(mi) if indent < mi => break,
            _ => {}
        }
        first_start.get_or_insert(pos + indent);
        last_end = strip_cr(src, pos, le);
        if le == limit {
            break;
        }
        pos = le + 1;
    }
    first_start.map(|fs| (fs, last_end)).unwrap_or((cur, cur))
}

#[allow(clippy::too_many_arguments, clippy::too_many_lines)]
pub(super) fn run_pat<const EMIT: bool>(
    src_str: &str,
    start_pos: usize,
    mut limit: usize,
    start_off: u16,
    cm: &CompiledVM,
    mut e: Option<&mut Emitter<'_>>,
    outer: Option<(u8, &[u8], VMTrans)>,
    ps: &mut PatScratch,
    bt_base: usize,
) -> Option<usize> {
    let src = src_str.as_bytes();
    let code = cm.pat_code;
    let mut pc = start_off as usize;
    let mut cur = start_pos;
    let mut marks = [0u32; 16];
    let mut n_acts = 0usize;
    let mut sp = bt_base;
    let mut last_close: Option<CloseCond> = None;

    loop {
        let op = code[pc];
        pc += 1;
        let mut failed = false;

        match op {
            PAT_OP_RET => {
                if EMIT
                    && n_acts > 0
                    && let Some(em) = e.as_deref_mut()
                {
                    flush_pat_actions(
                        src_str,
                        &marks,
                        &mut ps.acts[..n_acts],
                        &mut last_close,
                        outer,
                        cm,
                        em,
                    );
                }
                return Some(cur);
            }

            PAT_OP_BYTE => {
                let b = code[pc];
                pc += 1;
                if cur < limit && src[cur] == b {
                    cur += 1;
                } else {
                    failed = true;
                }
            }

            PAT_OP_LIT | PAT_OP_LIT_FOLD => {
                let s = cm.strings[code[pc] as usize].as_bytes();
                pc += 1;
                if match_prefix(&src[..limit], cur, s, op == PAT_OP_LIT_FOLD) {
                    cur += s.len();
                } else {
                    failed = true;
                }
            }

            PAT_OP_CLASS => {
                let m = &cm.masks[code[pc] as usize];
                pc += 1;
                if cur >= limit || !has_bit(m, src[cur]) {
                    failed = true;
                } else if src[cur] >= 0x80 {
                    cur = skip_utf8_char(src, cur).min(limit);
                } else {
                    cur += 1;
                }
            }

            PAT_OP_SPAN0 | PAT_OP_SPAN1 => {
                let m = &cm.masks[code[pc] as usize];
                pc += 1;
                let start = cur;
                while cur < limit && has_bit(m, src[cur]) {
                    cur += 1;
                }
                if op == PAT_OP_SPAN1 && cur == start {
                    failed = true;
                }
            }

            PAT_OP_SPAN_RANGE => {
                let m = &cm.masks[code[pc] as usize];
                let (min_len, max_len) = (code[pc + 1] as usize, code[pc + 2] as usize);
                pc += 3;
                let mut count = 0;
                while cur < limit && (max_len == 0 || count < max_len) && has_bit(m, src[cur]) {
                    cur = if src[cur] >= 0x80 {
                        skip_utf8_char(src, cur).min(limit)
                    } else {
                        cur + 1
                    };
                    count += 1;
                }
                if count < min_len {
                    failed = true;
                }
            }

            PAT_OP_ANY_UTF8 => {
                if cur < limit {
                    cur = skip_utf8_char(src, cur).min(limit);
                } else {
                    failed = true;
                }
            }

            PAT_OP_ASSERT => {
                let kind = code[pc];
                pc += 1;
                failed = !match kind {
                    0 => cur >= limit,
                    1 => {
                        cur >= limit
                            || src[cur] == b'\n'
                            || (src[cur] == b'\r' && cur + 1 < limit && src[cur + 1] == b'\n')
                    }
                    2 => cur == 0 && e.as_deref().is_none_or(|em| !em.is_resumed()),
                    3 => cur >= limit || is_word_space(src[cur]),
                    _ => false,
                };
            }

            PAT_OP_CHOICE8 | PAT_OP_CHOICE16 => {
                let fail_pc = read_rel_target(code, &mut pc, op == PAT_OP_CHOICE16);
                match code[pc] {
                    PAT_OP_BYTE if cur >= limit || src[cur] != code[pc + 1] => {
                        pc = fail_pc;
                        continue;
                    }
                    PAT_OP_LIT => {
                        let s = cm.strings[code[pc + 1] as usize].as_bytes();
                        if limit - cur < s.len() || (!s.is_empty() && src[cur] != s[0]) {
                            pc = fail_pc;
                            continue;
                        }
                    }
                    _ => {}
                }
                if sp < ps.bt.len() {
                    ps.bt[sp] = PatBT {
                        cur: cur as u32,
                        limit: limit as u32,
                        fail_pc: fail_pc as u16,
                        n_acts: n_acts as u8,
                    };
                    sp += 1;
                }
            }

            PAT_OP_COMMIT8 | PAT_OP_COMMIT16 => {
                let target = read_rel_target(code, &mut pc, op == PAT_OP_COMMIT16);
                if sp > bt_base {
                    sp -= 1;
                }
                pc = target;
            }

            PAT_OP_LOOK => {
                let hdr = code[pc];
                pc += 1;
                let len = if hdr & 2 != 0 {
                    let l = u16::from_le_bytes([code[pc], code[pc + 1]]) as usize;
                    pc += 2;
                    l
                } else {
                    let l = code[pc] as usize;
                    pc += 1;
                    l
                };
                let sub_i = pc;
                pc += len;
                let matched = match (len, code[sub_i]) {
                    (3, PAT_OP_BYTE) => cur < limit && src[cur] == code[sub_i + 1],
                    (3, PAT_OP_CLASS) => {
                        cur < limit && has_bit(&cm.masks[code[sub_i + 1] as usize], src[cur])
                    }
                    (3, PAT_OP_LIT) => {
                        let s = cm.strings[code[sub_i + 1] as usize].as_bytes();
                        limit - cur >= s.len() && &src[cur..cur + s.len()] == s
                    }
                    _ => {
                        run_pat::<false>(src_str, cur, limit, sub_i as u16, cm, None, None, ps, sp)
                            .is_some()
                    }
                };
                if matched == (hdr & 1 != 0) {
                    failed = true;
                }
            }

            PAT_OP_MARK => {
                marks[code[pc] as usize] = cur as u32;
                pc += 1;
            }

            PAT_OP_EMIT_CUR | PAT_OP_EMIT_SPAN => {
                let a = marks[code[pc] as usize] as usize;
                let (mut b, kf) = if op == PAT_OP_EMIT_CUR {
                    let kf = code[pc + 1];
                    pc += 2;
                    (cur, kf)
                } else {
                    let (b, kf) = (marks[code[pc + 1] as usize] as usize, code[pc + 2]);
                    pc += 3;
                    (b, kf)
                };
                if kf & 0x80 != 0 {
                    b = trim_right_hspace(src, a, b);
                    if b <= a {
                        failed = true;
                    }
                }
                if EMIT && !failed && n_acts < ps.acts.len() {
                    ps.acts[n_acts] = PatAction {
                        a: a as u32,
                        b: b as u32,
                        kind: TokenKind::from_u8(kf & 0x7f),
                        ..PatAction::default()
                    };
                    n_acts += 1;
                }
            }

            PAT_OP_EMIT_TABLE => {
                let (a, mut b) = (
                    marks[code[pc] as usize] as usize,
                    marks[code[pc + 1] as usize] as usize,
                );
                let (la, mut lb) = (
                    marks[code[pc + 2] as usize] as usize,
                    marks[code[pc + 3] as usize] as usize,
                );
                let (t_idx, fb, flags) = (
                    code[pc + 4] as usize,
                    TokenKind::from_u8(code[pc + 5]),
                    code[pc + 6],
                );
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
                    if EMIT && !failed && n_acts < ps.acts.len() {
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
                if EMIT && n_acts < ps.acts.len() {
                    ps.acts[n_acts] = PatAction {
                        a: marks[code[pc] as usize],
                        b: marks[code[pc + 1] as usize],
                        embed_flags: code[pc + 2],
                        arg1: code[pc + 3],
                        arg2: code[pc + 4],
                        is_embed: true,
                        ..PatAction::default()
                    };
                    n_acts += 1;
                }
                pc += 5;
            }

            PAT_OP_BALANCED => {
                if !exec_balanced(
                    src_str, &mut cur, limit, code, &mut pc, &mut marks, cm, ps, sp,
                ) {
                    failed = true;
                }
            }

            PAT_OP_UNTIL => {
                let (str_idx, flags) = (code[pc], code[pc + 1]);
                pc += 2;
                let (after_mask_idx, after_mask) = if flags & 2 != 0 {
                    let m = code[pc];
                    pc += 1;
                    (m, Some(&cm.masks[m as usize]))
                } else {
                    (NO_MASK, None)
                };
                let end_slot = code[pc] as usize;
                pc += 1;
                let close_str = cm.strings[str_idx as usize].as_bytes();
                let end_pos = find_until(src, cur, limit, close_str, flags & 1 != 0, after_mask)
                    .map(|idx| {
                        if flags & 4 != 0 {
                            idx + close_str.len()
                        } else {
                            idx
                        }
                    })
                    .unwrap_or(limit);
                marks[end_slot] = end_pos as u32;
                cur = end_pos;
                if EMIT && outer.is_some() && (flags & 4) == 0 {
                    last_close = Some(CloseCond::Until {
                        str_idx,
                        flags,
                        after_mask_idx,
                    });
                }
            }

            PAT_OP_SCAN_DELIM_CLOSE => {
                let (be, ce) = scan_delim_close(
                    src,
                    cur,
                    limit,
                    marks[code[pc] as usize] as usize,
                    marks[code[pc + 1] as usize] as usize,
                    code[pc + 2],
                    code[pc + 3],
                    code[pc + 4],
                    cm,
                );
                marks[code[pc + 5] as usize] = be as u32;
                marks[code[pc + 6] as usize] = ce as u32;
                cur = ce;
                pc += 7;
            }

            PAT_OP_SCAN_LINE_CLOSE => {
                let (ds, de) = (
                    marks[code[pc] as usize] as usize,
                    marks[code[pc + 1] as usize] as usize,
                );
                let (flags, max_lead) = (code[pc + 2], code[pc + 3]);
                let (be, ce) = scan_line_close(src, cur, limit, &src[ds..de], flags, max_lead);
                marks[code[pc + 4] as usize] = be as u32;
                marks[code[pc + 5] as usize] = ce as u32;
                cur = ce;
                if EMIT && outer.is_some() && de > ds && de - ds <= 64 {
                    last_close = Some(CloseCond::LineDelim {
                        delim: src[ds..de].to_vec().into_boxed_slice(),
                        flags,
                        max_lead,
                        close_kind: TokenKind::Plain,
                    });
                }
                pc += 6;
            }

            PAT_OP_SCAN_INDENT_BLOCK => {
                let (id_a, id_b) = (code[pc + 1], code[pc + 2]);
                let id_span = (id_a != 0xff && id_b != 0xff)
                    .then(|| (marks[id_a as usize] as usize, marks[id_b as usize] as usize));
                let (bs, be) = scan_indent_block(
                    src,
                    cur,
                    limit,
                    marks[code[pc] as usize] as usize,
                    id_span,
                    code[pc + 3],
                );
                marks[code[pc + 4] as usize] = bs as u32;
                marks[code[pc + 5] as usize] = be as u32;
                cur = be;
                pc += 6;
            }

            PAT_OP_SET_LIMIT => {
                let max_bytes = u16::from_le_bytes([code[pc], code[pc + 1]]) as usize;
                pc += 2;
                let mut cap = cur.saturating_add(max_bytes);
                if cap < limit {
                    while cap > cur && (src[cap] & 0xc0) == 0x80 {
                        cap -= 1;
                    }
                    limit = cap;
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
                let esc_flags = code[pc];
                pc += 1;
                if cur < limit {
                    cur = scan_escape(src_str, cur, esc_flags).min(limit);
                } else {
                    failed = true;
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
