use super::pat::{PatScratch, run_pat};
use super::quoted::exec_quoted;
use super::{
    CF_BLOCK, CF_NESTED, CP_BEFORE_TABLE, CP_HAS_ADJ, CP_HAS_WS, CP_ON_FALLBACK, CP_ON_TABLE_HIT,
    CompiledVM, HDR_AT_LINE_START, HDR_PREV_INVERT, HDR_PREV_MASK, LF_CASE_INSENSITIVE,
    LF_REQUIRE_SPACE_AFTER, NF_DOT_LEADING, NO_MASK, NO_TABLE, RuleBody, TR_STAY, VMTrans,
    WC_BEFORE_TABLE, WC_ON_FALLBACK, WC_ON_TABLE_HIT, WF_CALL_PAREN, WF_CAMEL_TYPE,
    WF_REQUIRE_TABLE_HIT, WordRule, find_nl, has_bit, is_camel_type, is_word_space,
    lookup_word_trans, match_prefix, skip_hspace, wt_tag,
};
use crate::cursor::{find_bytes, is_digit, scan_nested_comment, scan_number};
use crate::{Emitter, TokenKind};

#[inline]
fn check_rule_hdr(
    src: &[u8],
    pos: usize,
    line_start: bool,
    resumed: bool,
    hdr: u8,
    prev_mask: u8,
    cm: &CompiledVM,
) -> bool {
    if hdr == 0 {
        return true;
    }
    if hdr & HDR_AT_LINE_START != 0 && !line_start {
        return false;
    }
    if hdr & HDR_PREV_MASK != 0 {
        let prev = if pos > 0 {
            Some(src[pos - 1])
        } else if resumed {
            Some(b'\n')
        } else {
            None
        };
        if let Some(pb) = prev
            && (hdr & HDR_PREV_INVERT != 0) == has_bit(&cm.masks[prev_mask as usize], pb)
        {
            return false;
        }
    }
    true
}

#[cold]
#[inline(never)]
#[allow(clippy::too_many_arguments)]
fn match_word_checks(
    src_str: &str,
    w: &[u8],
    end: usize,
    ws_opt: &mut Option<usize>,
    wr: &WordRule,
    when: u8,
    cm: &CompiledVM,
    ps: &mut PatScratch,
) -> Option<(TokenKind, usize)> {
    let src = src_str.as_bytes();
    let n = src.len();
    for chk in cm.word_checks(wr) {
        if chk.when != when {
            continue;
        }
        let p = if chk.consume || chk.no_space {
            end
        } else {
            *ws_opt.get_or_insert_with(|| skip_hspace(src, end))
        };
        let next_b = if p < n { src[p] } else { b'\n' };
        if !has_bit(&cm.masks[chk.guard_mask as usize], next_b) {
            continue;
        }
        if chk.skip_table != NO_TABLE
            && cm.tables[chk.skip_table as usize].lookup_bytes(w) != TokenKind::Plain
        {
            continue;
        }
        if let Some(pat_end) = run_pat::<false>(src_str, p, n, chk.pat_off, cm, None, None, ps, 0) {
            return Some((chk.kind, if chk.consume { pat_end } else { end }));
        }
    }
    None
}

#[inline]
pub(super) fn exec_word(
    src_str: &str,
    pos: usize,
    r: &WordRule,
    cm: &CompiledVM,
    e: &mut Emitter<'_>,
    ps: &mut PatScratch,
) -> Option<(usize, VMTrans)> {
    let src = src_str.as_bytes();
    let n = src.len();
    let cont = &cm.masks[r.cont_mask as usize];
    let mut end = pos + 1;
    while end < n && has_bit(cont, src[end]) {
        end += 1;
    }

    let w = &src[pos..end];
    let mut tr = r.trans;
    let mut ws_opt: Option<usize> = None;

    let may_check = if r.checks_len != 0 {
        let next_adj = if end < n { src[end] } else { b'\n' };
        let adj_hit = (r.check_phases & CP_HAS_ADJ != 0) && has_bit(&r.check_adj_mask, next_adj);
        let ws_hit = if r.check_phases & CP_HAS_WS != 0 {
            let p = *ws_opt.get_or_insert_with(|| skip_hspace(src, end));
            has_bit(&r.check_ws_mask, if p < n { src[p] } else { b'\n' })
        } else {
            false
        };
        adj_hit || ws_hit
    } else {
        false
    };

    if may_check
        && r.check_phases & CP_BEFORE_TABLE != 0
        && let Some((ck, new_end)) =
            match_word_checks(src_str, w, end, &mut ws_opt, r, WC_BEFORE_TABLE, cm, ps)
    {
        if ck != TokenKind::Plain {
            e.emit_vm(pos, new_end, ck);
        }
        return Some((new_end, tr));
    }

    let mut demoted = false;
    if r.table_idx != NO_TABLE {
        let k = cm.tables[r.table_idx as usize].lookup_bytes(w);
        if k != TokenKind::Plain {
            if may_check
                && r.check_phases & CP_ON_TABLE_HIT != 0
                && let Some((ck, new_end)) =
                    match_word_checks(src_str, w, end, &mut ws_opt, r, WC_ON_TABLE_HIT, cm, ps)
            {
                if ck != TokenKind::Plain {
                    e.emit_vm(pos, new_end, ck);
                    return Some((new_end, tr));
                }
                end = new_end;
                demoted = true;
            }
            if !demoted {
                if k == r.kind_trans_kind && r.kind_trans.op != TR_STAY {
                    tr = r.kind_trans;
                }
                if !r.word_trans.is_empty()
                    && has_bit(
                        &r.wt_first_mask,
                        wt_tag(src[pos], src[end - 1], w.len(), r.word_trans_fold),
                    )
                    && let Some(wt) = lookup_word_trans(w, &r.word_trans, r.word_trans_fold)
                {
                    tr = wt.trans;
                }
                e.emit_vm(pos, end, k);
                return Some((end, tr));
            }
        }
    }

    if r.flags & WF_REQUIRE_TABLE_HIT != 0 {
        return None;
    }

    let mut kind = TokenKind::Plain;
    if r.flags & WF_CAMEL_TYPE != 0 && is_camel_type(w) {
        kind = TokenKind::Type;
    }
    if kind == TokenKind::Plain
        && may_check
        && r.check_phases & CP_ON_FALLBACK != 0
        && let Some((ck, new_end)) =
            match_word_checks(src_str, w, end, &mut ws_opt, r, WC_ON_FALLBACK, cm, ps)
    {
        end = new_end;
        kind = ck;
    }
    if kind == TokenKind::Plain && r.flags & WF_CALL_PAREN != 0 {
        let p = *ws_opt.get_or_insert_with(|| skip_hspace(src, end));
        if p < n && src[p] == b'(' {
            kind = TokenKind::Func;
        }
    }
    if kind == TokenKind::Plain {
        kind = r.fallback_kind;
    }
    if kind != TokenKind::Plain {
        e.emit_vm(pos, end, kind);
    }
    Some((end, tr))
}

#[allow(clippy::too_many_arguments)]
pub(super) fn exec_rule(
    src_str: &str,
    pos: usize,
    line_start: bool,
    r_idx: u8,
    outer_mode: u8,
    outer_stack: &[u8],
    has_cp: bool,
    cm: &CompiledVM,
    e: &mut Emitter<'_>,
    ps: &mut PatScratch,
) -> Option<(usize, VMTrans)> {
    let rule = &cm.rules[r_idx as usize];
    let src = src_str.as_bytes();
    let n = src.len();
    if !check_rule_hdr(
        src,
        pos,
        line_start,
        e.is_resumed(),
        rule.hdr,
        rule.prev_mask,
        cm,
    ) {
        return None;
    }

    match &rule.body {
        RuleBody::Lit {
            emit,
            flags,
            next_mask,
            lits,
        } => {
            let fold = flags & LF_CASE_INSENSITIVE != 0;
            let req_space = flags & LF_REQUIRE_SPACE_AFTER != 0;
            for &lit in lits {
                if !match_prefix(src, pos, lit, fold) {
                    continue;
                }
                let end = pos + lit.len();
                if req_space && end < n && !is_word_space(src[end]) {
                    continue;
                }
                if *next_mask != NO_MASK
                    && (end >= n || !has_bit(&cm.masks[*next_mask as usize], src[end]))
                {
                    continue;
                }
                if *emit != TokenKind::Plain {
                    e.emit_vm(pos, end, *emit);
                }
                return Some((end, rule.trans));
            }
            None
        }

        RuleBody::Word(sub) => exec_word(src_str, pos, &cm.words[*sub as usize], cm, e, ps),

        RuleBody::Num {
            flags,
            suffix_mask,
            suffix_pat,
        } => {
            if flags & NF_DOT_LEADING != 0 && (pos + 1 >= n || !is_digit(src[pos + 1])) {
                return None;
            }
            let mut end = scan_number(src_str, pos);
            if *suffix_mask != NO_MASK
                && end < n
                && has_bit(&cm.masks[*suffix_mask as usize], src[end])
                && let Some(pat_end) =
                    run_pat::<false>(src_str, end, n, *suffix_pat, cm, None, None, ps, 0)
            {
                end = pat_end;
            }
            e.emit_vm(pos, end, TokenKind::Number);
            Some((end, rule.trans))
        }

        RuleBody::Quoted(q) => exec_quoted(src_str, pos, q, e),

        RuleBody::Comment {
            flags,
            open,
            close_str,
            lits,
        } => {
            if flags & CF_BLOCK != 0 {
                if !src[pos..].starts_with(open) {
                    return None;
                }
                let after = pos + open.len();
                let end = if flags & CF_NESTED != 0 {
                    scan_nested_comment(src, after, open, close_str)
                } else {
                    find_bytes(&src[after..], close_str)
                        .map(|idx| after + idx + close_str.len())
                        .unwrap_or(n)
                };
                e.emit_vm(pos, end, TokenKind::Comment);
                return Some((end, rule.trans));
            }
            for &lit in lits {
                if src[pos..].starts_with(lit) {
                    let end = find_nl(src, pos + lit.len(), n);
                    e.emit_vm(pos, end, TokenKind::Comment);
                    return Some((end, rule.trans));
                }
            }
            None
        }

        RuleBody::Pat { pat_off, .. } => {
            let outer = has_cp.then_some((outer_mode, outer_stack, rule.trans));
            run_pat::<true>(src_str, pos, n, *pat_off, cm, Some(e), outer, ps, 0)
                .map(|end| (end, rule.trans))
        }
    }
}
