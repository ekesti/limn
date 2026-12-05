use super::exec::{exec_rule, exec_word};
use super::pat::{PatScratch, find_until, run_pat, scan_fence_close, scan_line_close};
use super::quoted::scan_fast_quoted;
use super::{
    ACT_CHAIN_BASE, ACT_DEFAULT_RUN, ACT_DIRECT_BASE, ACT_EMIT_SINGLE_BASE, ACT_EMIT_TRANS_BASE,
    ACT_IDENT_FAST, ACT_IDENT_GUARD, ACT_IDENT_SIMPLE, ACT_LIT_GUARD, ACT_NEWLINE, ACT_NUMBER_FAST,
    ACT_POP_RECONSUME, ACT_QUOTED_FAST0, ACT_QUOTED_FAST1, ACT_SKIP_WS, ACT_SKIP_WS_NL, CompiledVM,
    NO_MASK, NO_TABLE, TR_POP, TR_POP_RECONSUME, TR_PUSH, TR_RESET, TR_SET, TR_SET_RECONSUME,
    TR_STAY, VMTrans, WF_CALL_PAREN, has_bit, lookup_word_trans, skip_hspace, skip_utf8_char,
    wt_tag,
};
use crate::cursor::scan_number;
use crate::engine::{Checkpoint, CloseCond, EmbedTarget};
use crate::{Emitter, TokenKind};

#[inline]
fn apply_trans(mode: u8, stack: &mut [u8; 64], sp: &mut usize, tr: VMTrans) -> u8 {
    match tr.op {
        TR_SET => tr.mode,
        TR_PUSH => {
            if *sp < 64 {
                stack[*sp] = if tr.ret_mode == 0xff {
                    mode
                } else {
                    tr.ret_mode
                };
                *sp += 1;
            }
            tr.mode
        }
        TR_POP => {
            if *sp > 0 {
                *sp -= 1;
                stack[*sp]
            } else {
                tr.mode
            }
        }
        TR_RESET => {
            *sp = 0;
            tr.mode
        }
        _ => mode,
    }
}

#[inline]
fn apply_reconsume(tr: VMTrans, stack: &[u8; 64], sp: &mut usize) -> u8 {
    if tr.op != TR_SET_RECONSUME && *sp > 0 {
        *sp -= 1;
        stack[*sp]
    } else {
        tr.mode
    }
}

pub(super) fn apply_trans_to_vec(mode: u8, stack_in: &[u8], tr: VMTrans) -> (u8, Box<[u8]>) {
    let mut stack = [0u8; 64];
    let mut sp = stack_in.len().min(64);
    stack[..sp].copy_from_slice(&stack_in[..sp]);
    let next = apply_trans(mode, &mut stack, &mut sp, tr);
    (next, stack[..sp].to_vec().into_boxed_slice())
}

#[allow(clippy::too_many_arguments)]
#[inline]
fn try_rule_chain(
    src_str: &str,
    i: usize,
    line_start: bool,
    chain: &[u8],
    outer_mode: u8,
    outer_stack: &[u8],
    cm: &CompiledVM,
    e: &mut Emitter<'_>,
    ps: &mut PatScratch,
) -> Option<(usize, VMTrans)> {
    for &r_idx in chain {
        if let Some(res) = exec_rule(
            src_str,
            i,
            line_start,
            r_idx,
            outer_mode,
            outer_stack,
            cm,
            e,
            ps,
        ) {
            return Some(res);
        }
    }
    None
}

pub(super) fn scan_vm(src_str: &str, cm: &CompiledVM, e: &mut Emitter<'_>) {
    scan_vm_mode(src_str, cm, cm.start_mode, e);
}

pub(super) fn scan_vm_mode(src_str: &str, cm: &CompiledVM, start_mode: u8, e: &mut Emitter<'_>) {
    if let Some((cp, frame_idx)) = e.take_resume() {
        if frame_idx < cp.embeds().len() {
            resume_embedded(src_str, cm, cp, frame_idx, e);
            return;
        }
        let (init_mode, init_stack) = cp.leaf_state(start_mode);
        let safe_mode = if (init_mode as usize) < cm.modes.len() {
            init_mode
        } else {
            start_mode
        };
        scan_vm_range(
            src_str, 0, cm, start_mode, safe_mode, init_stack, true, false, e,
        );
        return;
    }
    scan_vm_range(src_str, 0, cm, start_mode, start_mode, &[], true, false, e);
}

fn resume_embedded(
    src_str: &str,
    cm: &CompiledVM,
    cp: Checkpoint,
    frame_idx: usize,
    e: &mut Emitter<'_>,
) {
    let src = src_str.as_bytes();
    let n = src.len();
    let frame = cp.embeds()[frame_idx].clone();
    let (body_end, close_end, close_kind) = match &frame.close {
        CloseCond::Until {
            str_idx,
            flags,
            after_mask_idx,
        } => {
            let Some(&close_s) = cm.strings.get(*str_idx as usize) else {
                scan_vm_range(
                    src_str,
                    0,
                    cm,
                    cm.start_mode,
                    cm.start_mode,
                    &[],
                    true,
                    false,
                    e,
                );
                return;
            };
            let after_mask = (*after_mask_idx != NO_MASK)
                .then(|| cm.masks.get(*after_mask_idx as usize))
                .flatten();
            let close_b = close_s.as_bytes();
            let fold = (*flags & 1) != 0;
            let at_zero = close_b.len() > 1
                && close_b[0] == b'\n'
                && find_until(
                    src,
                    0,
                    n.min(close_b.len()),
                    &close_b[1..],
                    fold,
                    after_mask,
                ) == Some(0);
            let be = if at_zero {
                0
            } else {
                find_until(src, 0, n, close_b, fold, after_mask).unwrap_or(n)
            };
            (be, be, TokenKind::Plain)
        }
        CloseCond::Fence {
            ch,
            min_len,
            max_lead,
            close_kind,
        } => {
            let (be, ce) = scan_fence_close(src, 0, n, *ch, *min_len as usize, *max_lead as usize);
            (be, ce, *close_kind)
        }
        CloseCond::LineDelim {
            delim,
            flags,
            close_kind,
        } => {
            let (be, ce) = scan_line_close(src, 0, n, delim, *flags);
            (be, ce, *close_kind)
        }
    };

    if body_end > 0 {
        e.set_resume(cp, frame_idx + 1);
        match &frame.target {
            EmbedTarget::Direct {
                embed_idx,
                fallback,
            } => {
                let g = cm.embeds.get(*embed_idx as usize).map(|loader| loader());
                e.embed_opt(
                    src_str,
                    0,
                    body_end,
                    *fallback,
                    true,
                    Some(frame.clone()),
                    g.map(|gr| move |sub: &str, child: &mut Emitter<'_>| gr.scan_into(sub, child)),
                );
            }
            EmbedTarget::Lookup { lang, fallback } => {
                let g = e.lookup(lang);
                e.embed_opt(
                    src_str,
                    0,
                    body_end,
                    *fallback,
                    true,
                    Some(frame.clone()),
                    g.map(|gr| move |sub: &str, child: &mut Emitter<'_>| gr.scan_into(sub, child)),
                );
            }
            EmbedTarget::SelfMode {
                start_mode,
                fallback,
            } => {
                let sm = *start_mode;
                e.embed_opt(
                    src_str,
                    0,
                    body_end,
                    *fallback,
                    true,
                    Some(frame.clone()),
                    Some(|sub: &str, child: &mut Emitter<'_>| {
                        scan_vm_mode(sub, cm, sm, child);
                    }),
                );
            }
        }
    }

    if e.stopped() {
        return;
    }

    if close_end > body_end && close_kind != TokenKind::Plain {
        e.emit(body_end, close_end, close_kind);
    }

    if close_end < n {
        let outer_mode = if (frame.outer_mode as usize) < cm.modes.len() {
            frame.outer_mode
        } else {
            cm.start_mode
        };
        let line_start = close_end == 0 || src[close_end - 1] == b'\n';
        scan_vm_range(
            src_str,
            close_end,
            cm,
            cm.start_mode,
            outer_mode,
            &frame.outer_stack,
            line_start,
            close_end > 0,
            e,
        );
    }
}

#[allow(clippy::too_many_arguments, clippy::too_many_lines)]
fn scan_vm_range(
    src_str: &str,
    start_pos: usize,
    cm: &CompiledVM,
    start_mode: u8,
    init_mode: u8,
    init_stack: &[u8],
    init_line_start: bool,
    emit_cp_at_start: bool,
    e: &mut Emitter<'_>,
) {
    let src = src_str.as_bytes();
    let n = src.len();
    if start_pos >= n {
        return;
    }
    let mut stack = [0u8; 64];
    let mut ps = PatScratch::default();
    let mut sp = init_stack.len().min(64);
    for (idx, &m_id) in init_stack[..sp].iter().enumerate() {
        stack[idx] = if (m_id as usize) < cm.modes.len() {
            m_id
        } else {
            start_mode
        };
    }
    let mut mode = init_mode;
    let mut m = &cm.modes[mode as usize];
    let mut i = start_pos;
    let mut line_start = init_line_start;
    let has_cp = e.checkpoints_active();
    let mut last_cp = if emit_cp_at_start {
        usize::MAX
    } else {
        start_pos
    };

    while i < n && !e.stopped() {
        if has_cp && i != last_cp && i > 0 && src[i - 1] == b'\n' && line_start {
            last_cp = i;
            if !e.emit_checkpoint(i, start_mode, mode, &stack[..sp]) {
                break;
            }
        }
        let b = src[i];
        let act = m.action[b as usize];

        match act {
            ACT_SKIP_WS => {
                i += 1;
                while i < n && src[i] <= b' ' && matches!(src[i], b' ' | b'\t' | b'\r') {
                    i += 1;
                }
                continue;
            }

            ACT_SKIP_WS_NL => {
                if b == b'\n' {
                    line_start = true;
                    i += 1;
                    if has_cp {
                        continue;
                    }
                } else {
                    i += 1;
                }
                while i < n {
                    let c = src[i];
                    if c > b' ' {
                        break;
                    }
                    if matches!(c, b' ' | b'\t' | b'\r') {
                        i += 1;
                    } else if c == b'\n' {
                        line_start = true;
                        i += 1;
                        if has_cp {
                            break;
                        }
                    } else {
                        break;
                    }
                }
                continue;
            }

            ACT_DEFAULT_RUN => {
                let start = i;
                i += 1;
                if has_cp {
                    if b != b'\n' {
                        while i < n && m.action[src[i] as usize] == ACT_DEFAULT_RUN {
                            let c = src[i];
                            i += 1;
                            if c == b'\n' {
                                break;
                            }
                        }
                    }
                } else {
                    while i < n && m.action[src[i] as usize] == ACT_DEFAULT_RUN {
                        i += 1;
                    }
                }
                if m.default_kind != TokenKind::Plain {
                    e.emit(start, i, m.default_kind);
                }
                line_start = src[i - 1] == b'\n';
                if m.default_tr.op != TR_STAY {
                    mode = apply_trans(mode, &mut stack, &mut sp, m.default_tr);
                    m = &cm.modes[mode as usize];
                }
                continue;
            }

            ACT_NEWLINE => {
                i += 1;
                line_start = true;
                if m.newline_tr.op != TR_STAY {
                    mode = apply_trans(mode, &mut stack, &mut sp, m.newline_tr);
                    m = &cm.modes[mode as usize];
                }
                continue;
            }

            ACT_POP_RECONSUME => {
                mode = apply_reconsume(m.default_tr, &stack, &mut sp);
                m = &cm.modes[mode as usize];
                continue;
            }

            ACT_IDENT_SIMPLE => {
                let wr = &cm.words[m.fast_ident_idx as usize];
                let cont = &cm.masks[wr.cont_mask as usize];
                let mut end = i + 1;
                while end < n && has_bit(cont, src[end]) {
                    end += 1;
                }
                if wr.table_idx != NO_TABLE {
                    let w = &src[i..end];
                    let k = cm.tables[wr.table_idx as usize].lookup_bytes(w);
                    if k != TokenKind::Plain {
                        e.emit(i, end, k);
                        i = end;
                        line_start = false;
                        if !wr.word_trans.is_empty()
                            && has_bit(
                                &wr.wt_first_mask,
                                wt_tag(b, src[end - 1], w.len(), wr.word_trans_fold),
                            )
                            && let Some(wt) =
                                lookup_word_trans(w, &wr.word_trans, wr.word_trans_fold)
                        {
                            mode = apply_trans(mode, &mut stack, &mut sp, wt.trans);
                            m = &cm.modes[mode as usize];
                        }
                        continue;
                    }
                }
                if wr.flags & WF_CALL_PAREN != 0 {
                    let p = skip_hspace(src, end);
                    if p < n && src[p] == b'(' {
                        e.emit(i, end, TokenKind::Func);
                    }
                }
                i = end;
                line_start = false;
                continue;
            }

            ACT_IDENT_GUARD | ACT_IDENT_FAST => {
                if act == ACT_IDENT_GUARD
                    && i + 1 < n
                    && has_bit(&cm.masks[m.ident_guard_mask as usize], src[i + 1])
                    && let Some((end, tr)) = try_rule_chain(
                        src_str,
                        i,
                        line_start,
                        cm.chain_at(m, cm.guard_chain_byte(m, b)),
                        mode,
                        &stack[..sp],
                        cm,
                        e,
                        &mut ps,
                    )
                {
                    i = end;
                    line_start = end > 0 && src[end - 1] == b'\n';
                    if tr.op != TR_STAY {
                        mode = apply_trans(mode, &mut stack, &mut sp, tr);
                        m = &cm.modes[mode as usize];
                    }
                    continue;
                }
                if let Some((end, tr)) = exec_word(
                    src_str,
                    i,
                    &cm.words[m.fast_ident_idx as usize],
                    cm,
                    e,
                    &mut ps,
                ) {
                    i = end;
                    line_start = false;
                    if tr.op != TR_STAY {
                        mode = apply_trans(mode, &mut stack, &mut sp, tr);
                        m = &cm.modes[mode as usize];
                    }
                }
                continue;
            }

            ACT_NUMBER_FAST => {
                let mut end = scan_number(src_str, i);
                if m.num_suffix_mask != NO_MASK
                    && end < n
                    && has_bit(&cm.masks[m.num_suffix_mask as usize], src[end])
                    && let Some(pat_end) = run_pat(
                        src_str,
                        end,
                        n,
                        m.num_suffix_pat,
                        cm,
                        None,
                        None,
                        &mut ps,
                        0,
                    )
                {
                    end = pat_end;
                }
                e.emit(i, end, TokenKind::Number);
                i = end;
                line_start = false;
                if m.num_trans.op != TR_STAY {
                    mode = apply_trans(mode, &mut stack, &mut sp, m.num_trans);
                    m = &cm.modes[mode as usize];
                }
                continue;
            }

            ACT_QUOTED_FAST0 | ACT_QUOTED_FAST1 => {
                let fq = &cm.quoted[m.fast_quoted_idx[(act - ACT_QUOTED_FAST0) as usize] as usize];
                i = scan_fast_quoted(src_str, i, fq, e);
                line_start = false;
                if fq.trans.op != TR_STAY {
                    mode = apply_trans(mode, &mut stack, &mut sp, fq.trans);
                    m = &cm.modes[mode as usize];
                }
                continue;
            }

            ACT_LIT_GUARD => {
                let lg = cm.lit_guard_pool[m.lit_guards_off as usize + cm.guard_chain_byte(m, b)];
                if i + 1 < n
                    && has_bit(&cm.masks[lg.mask_idx as usize], src[i + 1])
                    && let Some((end, tr)) = try_rule_chain(
                        src_str,
                        i,
                        line_start,
                        cm.chain_at(m, lg.chain_idx as usize),
                        mode,
                        &stack[..sp],
                        cm,
                        e,
                        &mut ps,
                    )
                {
                    if end > i {
                        i = end;
                        line_start = src[end - 1] == b'\n';
                    }
                    if tr.op != TR_STAY {
                        mode = apply_trans(mode, &mut stack, &mut sp, tr);
                        m = &cm.modes[mode as usize];
                    }
                    continue;
                }
                if lg.emit != TokenKind::Plain {
                    e.emit(i, i + 1, lg.emit);
                }
                i += 1;
                line_start = false;
                if lg.trans.op != TR_STAY {
                    mode = apply_trans(mode, &mut stack, &mut sp, lg.trans);
                    m = &cm.modes[mode as usize];
                }
                continue;
            }

            ACT_EMIT_SINGLE_BASE..ACT_EMIT_TRANS_BASE => {
                let start = i;
                i += 1;
                while i < n && m.action[src[i] as usize] == act {
                    i += 1;
                }
                e.emit(start, i, TokenKind::from_u8(act - ACT_EMIT_SINGLE_BASE));
                line_start = false;
                continue;
            }

            ACT_EMIT_TRANS_BASE..ACT_DIRECT_BASE => {
                let sl = cm.fast_single_pool
                    [m.fast_single_off as usize + (act - ACT_EMIT_TRANS_BASE) as usize];
                if sl.emit != TokenKind::Plain {
                    e.emit(i, i + 1, sl.emit);
                }
                i += 1;
                line_start = false;
                if sl.trans.op != TR_STAY {
                    mode = apply_trans(mode, &mut stack, &mut sp, sl.trans);
                    m = &cm.modes[mode as usize];
                }
                continue;
            }

            _ => {}
        }

        let res = if act < ACT_CHAIN_BASE {
            exec_rule(
                src_str,
                i,
                line_start,
                act - ACT_DIRECT_BASE,
                mode,
                &stack[..sp],
                cm,
                e,
                &mut ps,
            )
        } else {
            try_rule_chain(
                src_str,
                i,
                line_start,
                cm.chain_at(m, (act - ACT_CHAIN_BASE) as usize),
                mode,
                &stack[..sp],
                cm,
                e,
                &mut ps,
            )
        };
        if let Some((end, tr)) = res {
            if end > i {
                i = end;
                line_start = src[end - 1] == b'\n';
            }
            if tr.op != TR_STAY {
                mode = apply_trans(mode, &mut stack, &mut sp, tr);
                m = &cm.modes[mode as usize];
            }
            continue;
        }

        if m.default_tr.op == TR_POP_RECONSUME || m.default_tr.op == TR_SET_RECONSUME {
            mode = apply_reconsume(m.default_tr, &stack, &mut sp);
            m = &cm.modes[mode as usize];
            continue;
        }

        if b == b'\n' {
            if m.default_kind != TokenKind::Plain {
                e.emit(i, i + 1, m.default_kind);
            }
            i += 1;
            line_start = true;
            if m.newline_tr.op != TR_STAY {
                mode = apply_trans(mode, &mut stack, &mut sp, m.newline_tr);
                m = &cm.modes[mode as usize];
            }
            continue;
        }

        let next = if b >= 0x80 {
            skip_utf8_char(src, i)
        } else {
            i + 1
        };
        if m.default_kind != TokenKind::Plain {
            e.emit(i, next, m.default_kind);
        }
        i = next;
        line_start = false;
        if m.default_tr.op != TR_STAY {
            mode = apply_trans(mode, &mut stack, &mut sp, m.default_tr);
            m = &cm.modes[mode as usize];
        }
    }
}
