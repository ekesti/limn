use super::exec::{exec_rule, exec_word};
use super::pat::{PatScratch, run_pat};
use super::quoted::{QUOTE_CLASS, scan_quoted_backslash, scan_raw_quoted};
use super::{
    ACT_CHAIN_BASE, ACT_DEFAULT_RUN, ACT_DIRECT_BASE, ACT_EMIT_SINGLE_BASE, ACT_EMIT_TRANS_BASE,
    ACT_IDENT_FAST, ACT_IDENT_GUARD, ACT_IDENT_SIMPLE, ACT_LIT_GUARD, ACT_NEWLINE, ACT_NUMBER_FAST,
    ACT_POP_RECONSUME, ACT_QUOTED_FAST0, ACT_QUOTED_FAST1, ACT_SKIP_WS, ACT_SKIP_WS_NL, CompiledVM,
    NO_MASK, Q_ESC_BACKSLASH, Q_ESC_NONE, QF_ESC_MASK, QF_MULTILINE, TR_POP, TR_POP_RECONSUME,
    TR_PUSH, TR_RESET, TR_SET, TR_SET_RECONSUME, TR_STAY, VMTrans, WF_CALL_PAREN, has_bit,
    lookup_word_trans, skip_hspace, token_kind, wt_tag,
};
use crate::cursor::scan_number;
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

pub(super) fn scan_vm(src_str: &str, cm: &CompiledVM, e: &mut Emitter<'_>) {
    scan_vm_mode(src_str, cm, cm.start_mode, e);
}

#[allow(clippy::too_many_lines)]
pub(super) fn scan_vm_mode(src_str: &str, cm: &CompiledVM, start_mode: u8, e: &mut Emitter<'_>) {
    let src = src_str.as_bytes();
    let n = src.len();
    if n == 0 {
        return;
    }
    let mut stack = [0u8; 64];
    let mut ps = PatScratch::default();
    let mut sp = 0usize;
    let mut mode = start_mode;
    let mut m = &cm.modes[mode as usize];
    let mut i = 0usize;
    let mut line_start = true;

    while i < n {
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
                }
                i += 1;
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
                    } else {
                        break;
                    }
                }
                continue;
            }

            ACT_DEFAULT_RUN => {
                let start = i;
                i += 1;
                while i < n && m.action[src[i] as usize] == ACT_DEFAULT_RUN {
                    i += 1;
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
                if m.default_tr.op == TR_SET_RECONSUME {
                    mode = m.default_tr.mode;
                } else if sp > 0 {
                    sp -= 1;
                    mode = stack[sp];
                } else {
                    mode = m.default_tr.mode;
                }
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
                if wr.table_idx >= 0 {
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
                {
                    let mut matched = false;
                    for &r_idx in m.chains[m.guard_chain[b as usize] as usize] {
                        if let Some((end, tr)) =
                            exec_rule(src_str, i, line_start, r_idx, cm, e, &mut ps)
                        {
                            i = end;
                            line_start = end > 0 && src[end - 1] == b'\n';
                            if tr.op != TR_STAY {
                                mode = apply_trans(mode, &mut stack, &mut sp, tr);
                                m = &cm.modes[mode as usize];
                            }
                            matched = true;
                            break;
                        }
                    }
                    if matched {
                        continue;
                    }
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
                    && let Some(pat_end) =
                        run_pat(src_str, end, n, m.num_suffix_pat, cm, None, &mut ps, 0)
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
                let esc_mode = fq.flags & QF_ESC_MASK;
                let multiline = fq.flags & QF_MULTILINE != 0;
                let end = if esc_mode == Q_ESC_NONE {
                    let fe = scan_raw_quoted(src, i + 1, fq.quote_byte, multiline);
                    e.emit(i, fe, fq.emit);
                    fe
                } else {
                    let q = fq.quote_byte;
                    let mut j = i + 1;
                    let mask = fq.stop_mask;
                    if mask != 0 {
                        while j < n && QUOTE_CLASS[src[j] as usize] & mask == 0 {
                            j += 1;
                        }
                    } else if multiline {
                        while j < n && src[j] != q && src[j] != b'\\' {
                            j += 1;
                        }
                    } else {
                        while j < n && src[j] != q && src[j] != b'\\' && src[j] != b'\n' {
                            j += 1;
                        }
                    }
                    if j < n && src[j] == b'\\' {
                        scan_quoted_backslash(
                            src_str,
                            i,
                            j,
                            q,
                            multiline,
                            esc_mode == Q_ESC_BACKSLASH,
                            fq.emit,
                            e,
                        )
                    } else {
                        let fe = if j < n && src[j] == q { j + 1 } else { j };
                        e.emit(i, fe, fq.emit);
                        fe
                    }
                };
                i = end;
                line_start = false;
                if fq.trans.op != TR_STAY {
                    mode = apply_trans(mode, &mut stack, &mut sp, fq.trans);
                    m = &cm.modes[mode as usize];
                }
                continue;
            }

            ACT_LIT_GUARD => {
                let lg = m.lit_guards[m.guard_chain[b as usize] as usize];
                if i + 1 < n && has_bit(&cm.masks[lg.mask_idx as usize], src[i + 1]) {
                    let mut matched = false;
                    for &r_idx in m.chains[lg.chain_idx as usize] {
                        if let Some((end, tr)) =
                            exec_rule(src_str, i, line_start, r_idx, cm, e, &mut ps)
                        {
                            if end > i {
                                i = end;
                                line_start = src[end - 1] == b'\n';
                            }
                            if tr.op != TR_STAY {
                                mode = apply_trans(mode, &mut stack, &mut sp, tr);
                                m = &cm.modes[mode as usize];
                            }
                            matched = true;
                            break;
                        }
                    }
                    if matched {
                        continue;
                    }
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
                e.emit(start, i, token_kind(act - ACT_EMIT_SINGLE_BASE));
                line_start = false;
                continue;
            }

            ACT_EMIT_TRANS_BASE..ACT_DIRECT_BASE => {
                let sl = m.fast_single[(act - ACT_EMIT_TRANS_BASE) as usize];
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

        let mut matched = false;
        if act < ACT_CHAIN_BASE {
            if let Some((end, tr)) = exec_rule(
                src_str,
                i,
                line_start,
                act - ACT_DIRECT_BASE,
                cm,
                e,
                &mut ps,
            ) {
                if end > i {
                    i = end;
                    line_start = src[end - 1] == b'\n';
                }
                if tr.op != TR_STAY {
                    mode = apply_trans(mode, &mut stack, &mut sp, tr);
                    m = &cm.modes[mode as usize];
                }
                matched = true;
            }
        } else {
            for &r_idx in m.chains[(act - ACT_CHAIN_BASE) as usize] {
                if let Some((end, tr)) = exec_rule(src_str, i, line_start, r_idx, cm, e, &mut ps) {
                    if end > i {
                        i = end;
                        line_start = src[end - 1] == b'\n';
                    }
                    if tr.op != TR_STAY {
                        mode = apply_trans(mode, &mut stack, &mut sp, tr);
                        m = &cm.modes[mode as usize];
                    }
                    matched = true;
                    break;
                }
            }
        }
        if matched {
            continue;
        }

        if m.default_tr.op == TR_POP_RECONSUME || m.default_tr.op == TR_SET_RECONSUME {
            if m.default_tr.op == TR_SET_RECONSUME {
                mode = m.default_tr.mode;
            } else if sp > 0 {
                sp -= 1;
                mode = stack[sp];
            } else {
                mode = m.default_tr.mode;
            }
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

        if m.default_kind != TokenKind::Plain {
            e.emit(i, i + 1, m.default_kind);
        }
        i += 1;
        line_start = false;
        if m.default_tr.op != TR_STAY {
            mode = apply_trans(mode, &mut stack, &mut sp, m.default_tr);
            m = &cm.modes[mode as usize];
        }
    }
}
