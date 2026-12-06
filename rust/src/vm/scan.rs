use super::exec::{exec_rule, exec_word};
use super::pat::{PatScratch, dispatch_embed, find_until, scan_line_close};
use super::{
    ACT_CHAIN_BASE, ACT_DEFAULT_RUN, ACT_DIRECT_BASE, ACT_EMIT_SINGLE_BASE, ACT_EMIT_TRANS_BASE,
    ACT_GUARD_BASE, ACT_IDENT, ACT_NEWLINE, ACT_POP_RECONSUME, ACT_SKIP_WS, ACT_SKIP_WS_NL,
    CompiledMode, CompiledVM, GUARD_HAS_MASK, GUARD_IDENT_FALLBACK, GUARD_OR_LINE_START, NO_MASK,
    TR_POP, TR_POP_RECONSUME, TR_PUSH, TR_RESET, TR_SET, TR_SET_RECONSUME, TR_STAY, VMTrans,
    has_bit, skip_utf8_char,
};
use crate::cursor::{find_byte, find_byte2, find_byte3};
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
    has_cp: bool,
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
            has_cp,
            cm,
            e,
            ps,
        ) {
            return Some(res);
        }
        if e.stopped() {
            return None;
        }
    }
    None
}

#[inline]
fn scan_default_run<const HAS_CP: bool>(src: &[u8], mut i: usize, m: &CompiledMode) -> usize {
    let n = src.len();
    if HAS_CP && m.action[b'\n' as usize] == ACT_DEFAULT_RUN {
        if src[i - 1] != b'\n' {
            while i < n && m.action[src[i] as usize] == ACT_DEFAULT_RUN {
                let c = src[i];
                i += 1;
                if c == b'\n' {
                    break;
                }
            }
        }
        return i;
    }
    let s = m.default_stops;
    match m.default_stop_cnt {
        1 => find_byte(&src[i..], s[0]).map(|r| i + r).unwrap_or(n),
        2 => find_byte2(&src[i..], s[0], s[1])
            .map(|r| i + r)
            .unwrap_or(n),
        3 => find_byte3(&src[i..], s[0], s[1], s[2])
            .map(|r| i + r)
            .unwrap_or(n),
        _ => {
            while i < n && m.action[src[i] as usize] == ACT_DEFAULT_RUN {
                i += 1;
            }
            i
        }
    }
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
        dispatch_range(
            src_str, 0, cm, start_mode, safe_mode, init_stack, true, false, e,
        );
        return;
    }
    let emit_at_start = e.embed_at_line_start();
    dispatch_range(
        src_str,
        0,
        cm,
        start_mode,
        start_mode,
        &[],
        true,
        emit_at_start,
        e,
    );
}

#[inline]
#[allow(clippy::too_many_arguments)]
fn dispatch_range(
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
    let has_cp = e.checkpoints_active();
    let scan = if has_cp {
        scan_vm_range::<true>
    } else {
        scan_vm_range::<false>
    };
    scan(
        src_str,
        start_pos,
        cm,
        start_mode,
        init_mode,
        init_stack,
        init_line_start,
        has_cp && emit_cp_at_start,
        e,
    );
}

#[cold]
#[inline(never)]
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
    let (body_end, close_start, close_end, close_kind) = match &frame.close {
        CloseCond::Until {
            str_idx,
            flags,
            after_mask_idx,
        } => {
            let Some(&close_s) = cm.strings.get(*str_idx as usize) else {
                dispatch_range(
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
            (be, be, be, TokenKind::Plain)
        }
        CloseCond::LineDelim {
            delim,
            flags,
            max_lead,
            close_kind,
        } => {
            let (be, ce) = scan_line_close(src, 0, n, delim, *flags, *max_lead);
            (be, be, ce, *close_kind)
        }
    };

    if body_end > 0 {
        e.set_resume(cp, frame_idx + 1);
        let (mode, arg1, arg2, lang_opt) = match &frame.target {
            EmbedTarget::Direct {
                embed_idx,
                fallback,
            } => (0, *embed_idx, *fallback as u8, None),
            EmbedTarget::Lookup { lang, fallback } => (1, 0, *fallback as u8, Some(lang.as_ref())),
            EmbedTarget::SelfMode {
                start_mode,
                fallback,
            } => (3, *start_mode, *fallback as u8, None),
        };
        dispatch_embed(
            src_str,
            0,
            body_end,
            mode,
            arg1,
            arg2,
            lang_opt,
            true,
            Some(frame.clone()),
            cm,
            e,
        );
    }
    if e.stopped() {
        return;
    }
    if close_end > close_start && close_kind != TokenKind::Plain {
        e.emit(close_start, close_end, close_kind);
    }
    if close_end < n {
        let outer_mode = if (frame.outer_mode as usize) < cm.modes.len() {
            frame.outer_mode
        } else {
            cm.start_mode
        };
        let line_start = close_end == 0 || src[close_end - 1] == b'\n';
        dispatch_range(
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
fn scan_vm_range<const HAS_CP: bool>(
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
    let mut last_cp = if emit_cp_at_start {
        usize::MAX
    } else {
        start_pos
    };

    macro_rules! step_trans {
        ($tr:expr) => {
            if $tr.op != TR_STAY {
                mode = apply_trans(mode, &mut stack, &mut sp, $tr);
                m = &cm.modes[mode as usize];
            }
        };
    }

    macro_rules! run_ident {
        () => {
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
                step_trans!(tr);
            }
        };
    }

    while i < n && !e.stopped() {
        if HAS_CP
            && line_start
            && i != last_cp
            && ((i == 0 && emit_cp_at_start) || (i > 0 && src[i - 1] == b'\n'))
        {
            last_cp = i;
            if !e.emit_checkpoint(i, start_mode, mode, &stack[..sp]) {
                break;
            }
        }
        let b = src[i];
        let act = m.action[b as usize];

        let matched = match act {
            ACT_SKIP_WS => {
                i += 1;
                while i < n && src[i] <= b' ' && matches!(src[i], b' ' | b'\t' | b'\r') {
                    i += 1;
                }
                continue;
            }

            ACT_SKIP_WS_NL => {
                i += 1;
                if b == b'\n' {
                    line_start = true;
                    if HAS_CP {
                        continue;
                    }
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
                        if HAS_CP {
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
                i = scan_default_run::<HAS_CP>(src, i + 1, m);
                if m.default_kind != TokenKind::Plain {
                    e.emit_vm(start, i, m.default_kind);
                }
                line_start = src[i - 1] == b'\n';
                step_trans!(m.default_tr);
                continue;
            }

            ACT_NEWLINE => {
                i += 1;
                line_start = true;
                step_trans!(m.newline_tr);
                continue;
            }

            ACT_POP_RECONSUME => {
                mode = apply_reconsume(m.default_tr, &stack, &mut sp);
                m = &cm.modes[mode as usize];
                continue;
            }

            ACT_IDENT => {
                run_ident!();
                continue;
            }

            ACT_EMIT_SINGLE_BASE..ACT_EMIT_TRANS_BASE => {
                let start = i;
                i += 1;
                while i < n && m.action[src[i] as usize] == act {
                    i += 1;
                }
                e.emit_vm(start, i, TokenKind::from_u8(act - ACT_EMIT_SINGLE_BASE));
                line_start = false;
                continue;
            }

            ACT_EMIT_TRANS_BASE..ACT_GUARD_BASE => {
                let sl = cm.fast_single_pool
                    [m.fast_single_off as usize + (act - ACT_EMIT_TRANS_BASE) as usize];
                if sl.emit != TokenKind::Plain {
                    e.emit_vm(i, i + 1, sl.emit);
                }
                i += 1;
                line_start = false;
                step_trans!(sl.trans);
                continue;
            }

            ACT_GUARD_BASE..ACT_DIRECT_BASE => {
                let g = &cm.guard_pool[m.guards_off as usize + (act - ACT_GUARD_BASE) as usize];
                let trigger = (g.flags & GUARD_OR_LINE_START != 0 && line_start)
                    || (g.flags & GUARD_HAS_MASK != 0 && i + 1 < n && has_bit(&g.mask, src[i + 1]));
                if trigger {
                    if let Some((end, tr)) = try_rule_chain(
                        src_str,
                        i,
                        line_start,
                        cm.chain_at(m, g.chain_idx as usize),
                        mode,
                        &stack[..sp],
                        HAS_CP,
                        cm,
                        e,
                        &mut ps,
                    ) {
                        if end > i {
                            i = end;
                            line_start = src[end - 1] == b'\n';
                        }
                        step_trans!(tr);
                        continue;
                    }
                    if e.stopped() {
                        break;
                    }
                }
                if g.flags & GUARD_IDENT_FALLBACK != 0 {
                    run_ident!();
                } else {
                    if g.emit != TokenKind::Plain {
                        e.emit_vm(i, i + 1, g.emit);
                    }
                    i += 1;
                    line_start = false;
                    step_trans!(g.trans);
                }
                continue;
            }

            ACT_DIRECT_BASE..ACT_CHAIN_BASE => exec_rule(
                src_str,
                i,
                line_start,
                act - ACT_DIRECT_BASE,
                mode,
                &stack[..sp],
                HAS_CP,
                cm,
                e,
                &mut ps,
            ),

            _ => try_rule_chain(
                src_str,
                i,
                line_start,
                cm.chain_at(m, (act - ACT_CHAIN_BASE) as usize),
                mode,
                &stack[..sp],
                HAS_CP,
                cm,
                e,
                &mut ps,
            ),
        };

        if e.stopped() {
            break;
        }
        if let Some((end, tr)) = matched {
            if end > i {
                i = end;
                line_start = src[end - 1] == b'\n';
            }
            step_trans!(tr);
            continue;
        }
        if m.default_tr.op == TR_POP_RECONSUME || m.default_tr.op == TR_SET_RECONSUME {
            mode = apply_reconsume(m.default_tr, &stack, &mut sp);
            m = &cm.modes[mode as usize];
            continue;
        }
        if b == b'\n' {
            if m.default_kind != TokenKind::Plain {
                e.emit_vm(i, i + 1, m.default_kind);
            }
            i += 1;
            line_start = true;
            step_trans!(m.newline_tr);
            continue;
        }
        let next = if b >= 0x80 {
            skip_utf8_char(src, i)
        } else {
            i + 1
        };
        if m.default_kind != TokenKind::Plain {
            e.emit_vm(i, next, m.default_kind);
        }
        i = next;
        line_start = false;
        step_trans!(m.default_tr);
    }
}
