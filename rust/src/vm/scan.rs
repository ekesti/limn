use super::exec::exec_rule;
use super::pat::{PatScratch, exec_pat_match};
use super::quoted::{
    quoted_colon_kind, scan_quoted_esc_tail, scan_quoted_non_raw, scan_raw_quoted,
};
use super::{
    ACT_CHAIN_BASE, ACT_DEFAULT_RUN, ACT_DIRECT_BASE, ACT_EMIT_SINGLE_BASE, ACT_EMIT_TRANS_BASE,
    ACT_IDENT_FAST, ACT_IDENT_GUARD, ACT_IDENT_SIMPLE, ACT_LIT_GUARD, ACT_NEWLINE, ACT_NUMBER_FAST,
    ACT_POP_RECONSUME, ACT_QUOTED_FAST0, ACT_QUOTED_FAST1, ACT_SKIP_WS, ACT_SKIP_WS_NL, CompiledVM,
    Q_ESC_BACKSLASH, Q_ESC_NONE, TR_POP, TR_POP_RECONSUME, TR_PUSH, TR_RESET, TR_SET,
    TR_SET_RECONSUME, TR_STAY, VMTrans, WC_BEFORE_TABLE, WC_ON_FALLBACK, WC_ON_TABLE_HIT, has_bit,
    is_bang_macro_at, lookup_word_trans, skip_hspace, token_kind, wt_tag,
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

#[allow(clippy::too_many_lines)]
pub(super) fn scan_vm(src_str: &str, cm: &CompiledVM, e: &mut Emitter<'_>) {
    let src = src_str.as_bytes();
    let n = src.len();
    if n == 0 {
        return;
    }
    let mut stack = [0u8; 64];
    let mut ps = PatScratch::default();
    let mut sp = 0usize;
    let mut mode = cm.start_mode;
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
                let fi = &m.fast_ident;
                let mut end = i + 1;
                while end < n && fi.cont[src[end] as usize] != 0 {
                    end += 1;
                }
                if fi.table_idx >= 0 {
                    let w = &src[i..end];
                    let k = cm.tables[fi.table_idx as usize].lookup_bytes(w);
                    if k != TokenKind::Plain {
                        e.emit(i, end, k);
                        i = end;
                        line_start = false;
                        if !fi.word_trans.is_empty()
                            && has_bit(&fi.wt_first_mask, wt_tag(b, src[end - 1], w.len()))
                            && let Some(wt) = lookup_word_trans(w, &fi.word_trans)
                        {
                            mode = apply_trans(mode, &mut stack, &mut sp, wt.trans);
                            m = &cm.modes[mode as usize];
                        }
                        continue;
                    }
                }
                if fi.bang_macro && is_bang_macro_at(src, end) {
                    e.emit(i, end + 1, TokenKind::Func);
                    i = end + 1;
                    line_start = false;
                    continue;
                }
                if fi.call_paren {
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
                if act == ACT_IDENT_GUARD && i + 1 < n && has_bit(&m.ident_guard_mask, src[i + 1]) {
                    let mut matched = false;
                    for &r_idx in m.chains[m.guard_chain[b as usize] as usize] {
                        if let Some((end, tr)) = exec_rule(
                            src_str,
                            i,
                            line_start,
                            &cm.rules[r_idx as usize],
                            cm,
                            e,
                            &mut ps,
                        ) {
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
                let fi = &m.fast_ident;
                let mut end = i + 1;
                while end < n && fi.cont[src[end] as usize] != 0 {
                    end += 1;
                }

                let w = &src[i..end];
                let mut next_tr = fi.trans;
                let mut kind = TokenKind::Plain;
                let mut pre_matched = false;
                for chk in &fi.checks[..fi.n_checks as usize] {
                    if chk.when != WC_BEFORE_TABLE {
                        continue;
                    }
                    let p = skip_hspace(src, end);
                    if p < n
                        && has_bit(&chk.guard, src[p])
                        && exec_pat_match(src_str, p, cm, chk.pat_off, &mut ps)
                    {
                        kind = chk.kind;
                        pre_matched = true;
                        break;
                    }
                }
                if !pre_matched && fi.table_idx >= 0 {
                    let k = cm.tables[fi.table_idx as usize].lookup_bytes(w);
                    if k != TokenKind::Plain {
                        for chk in &fi.checks[..fi.n_checks as usize] {
                            if chk.when != WC_ON_TABLE_HIT {
                                continue;
                            }
                            let p = skip_hspace(src, end);
                            if p < n
                                && has_bit(&chk.guard, src[p])
                                && (chk.skip_table < 0
                                    || cm.tables[chk.skip_table as usize].lookup_bytes(w)
                                        == TokenKind::Plain)
                                && exec_pat_match(src_str, p, cm, chk.pat_off, &mut ps)
                            {
                                kind = chk.kind;
                                pre_matched = true;
                                break;
                            }
                        }
                        if !pre_matched {
                            kind = k;
                            if k == TokenKind::Keyword && fi.kwd_trans.op != TR_STAY {
                                next_tr = fi.kwd_trans;
                            }
                            if !fi.word_trans.is_empty()
                                && has_bit(&fi.wt_first_mask, wt_tag(b, src[end - 1], w.len()))
                                && let Some(wt) = lookup_word_trans(w, &fi.word_trans)
                            {
                                next_tr = wt.trans;
                            }
                            pre_matched = true;
                        }
                    }
                }
                if !pre_matched {
                    if fi.bang_macro && is_bang_macro_at(src, end) {
                        e.emit(i, end + 1, TokenKind::Func);
                        i = end + 1;
                        line_start = false;
                        if next_tr.op != TR_STAY {
                            mode = apply_trans(mode, &mut stack, &mut sp, next_tr);
                            m = &cm.modes[mode as usize];
                        }
                        continue;
                    }
                    if !fi.non_table_word_trans.is_empty()
                        && has_bit(&fi.non_table_wt_mask, wt_tag(b, src[end - 1], w.len()))
                        && let Some(wt) = lookup_word_trans(w, &fi.non_table_word_trans)
                    {
                        next_tr = wt.trans;
                    }
                    for chk in &fi.checks[..fi.n_checks as usize] {
                        if chk.when != WC_ON_FALLBACK {
                            continue;
                        }
                        let p = skip_hspace(src, end);
                        if p < n
                            && has_bit(&chk.guard, src[p])
                            && exec_pat_match(src_str, p, cm, chk.pat_off, &mut ps)
                        {
                            kind = chk.kind;
                            break;
                        }
                    }
                    if kind == TokenKind::Plain && fi.call_paren {
                        let p = skip_hspace(src, end);
                        if p < n && src[p] == b'(' {
                            kind = TokenKind::Func;
                        }
                    }
                    if kind == TokenKind::Plain {
                        kind = fi.fallback_kind;
                    }
                }
                if kind != TokenKind::Plain {
                    e.emit(i, end, kind);
                }
                i = end;
                line_start = false;
                if next_tr.op != TR_STAY {
                    mode = apply_trans(mode, &mut stack, &mut sp, next_tr);
                    m = &cm.modes[mode as usize];
                }
                continue;
            }

            ACT_NUMBER_FAST => {
                let end = scan_number(src_str, i);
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
                let fq = &m.fast_quoted[(act - ACT_QUOTED_FAST0) as usize];
                let end = if fq.esc_mode == Q_ESC_NONE {
                    let fe = scan_raw_quoted(src, i + 1, fq.quote_byte, fq.multiline);
                    let kind = if fq.colon_key {
                        quoted_colon_kind(src, fe, fq.emit)
                    } else {
                        fq.emit
                    };
                    e.emit(i, fe, kind);
                    fe
                } else {
                    let q = fq.quote_byte;
                    let stop = &fq.stop;
                    let mut j = i + 1;
                    while j < n && stop[src[j] as usize] == 0 {
                        j += 1;
                    }
                    if j < n && src[j] == b'\\' {
                        let escapes = fq.esc_mode == Q_ESC_BACKSLASH;
                        if !fq.colon_key && escapes {
                            scan_quoted_esc_tail(src_str, i, j, q, fq.multiline, fq.emit, e)
                        } else {
                            scan_quoted_non_raw(
                                src_str,
                                i,
                                j,
                                q,
                                fq.multiline,
                                escapes,
                                fq.colon_key,
                                fq.emit,
                                e,
                            )
                        }
                    } else {
                        let fe = if j < n && src[j] == q { j + 1 } else { j };
                        let kind = if fq.colon_key {
                            quoted_colon_kind(src, fe, fq.emit)
                        } else {
                            fq.emit
                        };
                        e.emit(i, fe, kind);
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
                if i + 1 < n && has_bit(&lg.mask, src[i + 1]) {
                    let mut matched = false;
                    for &r_idx in m.chains[lg.chain_idx as usize] {
                        if let Some((end, tr)) = exec_rule(
                            src_str,
                            i,
                            line_start,
                            &cm.rules[r_idx as usize],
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
                &cm.rules[(act - ACT_DIRECT_BASE) as usize],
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
                if let Some((end, tr)) = exec_rule(
                    src_str,
                    i,
                    line_start,
                    &cm.rules[r_idx as usize],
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
