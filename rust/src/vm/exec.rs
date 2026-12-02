use super::pat::{PatScratch, eval_word_check, run_pat};
use super::quoted::exec_quoted;
use super::{
    CF_BLOCK, CF_NESTED, CompiledVM, HDR_AT_LINE_START, HDR_PREV_INVERT, HDR_PREV_MASK,
    LF_CASE_INSENSITIVE, LF_REQUIRE_SPACE_AFTER, NF_DOT_LEADING, NO_MASK, RuleRef, TR_STAY,
    VMTrans, WC_BEFORE_TABLE, WC_ON_FALLBACK, WC_ON_TABLE_HIT, WF_CALL_PAREN, WF_REQUIRE_TABLE_HIT,
    WordRule, find_nl, has_bit, is_word_space, lookup_word_trans, match_prefix, wt_tag,
};
use crate::cursor::{find_bytes, has_call_paren, is_digit, scan_nested_comment, scan_number};
use crate::{Emitter, TokenKind};

#[inline]
fn check_rule_hdr(
    src: &[u8],
    pos: usize,
    line_start: bool,
    hdr: u8,
    prev_mask: u8,
    cm: &CompiledVM,
) -> bool {
    if hdr & HDR_AT_LINE_START != 0 && !line_start {
        return false;
    }
    if hdr & HDR_PREV_MASK != 0 && pos > 0 {
        let hit = has_bit(&cm.masks[prev_mask as usize], src[pos - 1]);
        if (hdr & HDR_PREV_INVERT != 0) == hit {
            return false;
        }
    }
    true
}

#[allow(clippy::too_many_lines)]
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
    let flags = r.flags;
    let cont = &cm.masks[r.cont_mask as usize];
    let mut end = pos + 1;
    while end < n && has_bit(cont, src[end]) {
        end += 1;
    }

    let w = &src[pos..end];
    let mut tr = r.trans;
    let mut kind = TokenKind::Plain;
    for chk in &r.checks[..r.n_checks as usize] {
        if chk.when != WC_BEFORE_TABLE {
            continue;
        }
        if let Some(new_end) = eval_word_check(src_str, end, chk, cm, ps) {
            end = new_end;
            if chk.kind != TokenKind::Plain {
                e.emit(pos, end, chk.kind);
            }
            return Some((end, tr));
        }
    }
    let mut demoted = false;
    if r.table_idx >= 0 {
        let k = cm.tables[r.table_idx as usize].lookup_bytes(w);
        if k != TokenKind::Plain {
            for chk in &r.checks[..r.n_checks as usize] {
                if chk.when != WC_ON_TABLE_HIT {
                    continue;
                }
                if chk.skip_table >= 0
                    && cm.tables[chk.skip_table as usize].lookup_bytes(w) != TokenKind::Plain
                {
                    continue;
                }
                if let Some(new_end) = eval_word_check(src_str, end, chk, cm, ps) {
                    end = new_end;
                    if chk.kind != TokenKind::Plain {
                        e.emit(pos, end, chk.kind);
                        return Some((end, tr));
                    }
                    demoted = true;
                    break;
                }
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
                e.emit(pos, end, k);
                return Some((end, tr));
            }
        }
    }
    if flags & WF_REQUIRE_TABLE_HIT != 0 {
        return None;
    }
    for chk in &r.checks[..r.n_checks as usize] {
        if chk.when != WC_ON_FALLBACK {
            continue;
        }
        if let Some(new_end) = eval_word_check(src_str, end, chk, cm, ps) {
            end = new_end;
            kind = chk.kind;
            break;
        }
    }
    if kind == TokenKind::Plain && flags & WF_CALL_PAREN != 0 && has_call_paren(src_str, end) {
        kind = TokenKind::Func;
    }
    if kind == TokenKind::Plain {
        kind = r.fallback_kind;
    }
    if kind != TokenKind::Plain {
        e.emit(pos, end, kind);
    }
    Some((end, tr))
}

#[allow(clippy::too_many_arguments, clippy::too_many_lines)]
pub(super) fn exec_rule(
    src_str: &str,
    pos: usize,
    line_start: bool,
    r_idx: u8,
    cm: &CompiledVM,
    e: &mut Emitter<'_>,
    ps: &mut PatScratch,
) -> Option<(usize, VMTrans)> {
    let src = src_str.as_bytes();
    let n = src.len();

    match cm.rule_refs[r_idx as usize] {
        RuleRef::Lit(sub) => {
            let r = &cm.lits[sub as usize];
            if !check_rule_hdr(src, pos, line_start, r.hdr, r.prev_mask, cm) {
                return None;
            }
            let fold = r.flags & LF_CASE_INSENSITIVE != 0;
            let req_space = r.flags & LF_REQUIRE_SPACE_AFTER != 0;
            let has_next = r.next_mask != NO_MASK;
            for &lit in &r.lits {
                if match_prefix(src, pos, lit, fold) {
                    let end = pos + lit.len();
                    if req_space && end < n && !is_word_space(src[end]) {
                        continue;
                    }
                    if has_next && (end >= n || !has_bit(&cm.masks[r.next_mask as usize], src[end]))
                    {
                        continue;
                    }
                    if r.emit != TokenKind::Plain {
                        e.emit(pos, end, r.emit);
                    }
                    return Some((end, r.trans));
                }
            }
            None
        }

        RuleRef::Word(sub) => {
            let r = &cm.words[sub as usize];
            if !check_rule_hdr(src, pos, line_start, r.hdr, r.prev_mask, cm) {
                return None;
            }
            exec_word(src_str, pos, r, cm, e, ps)
        }

        RuleRef::Num(sub) => {
            let r = &cm.nums[sub as usize];
            if !check_rule_hdr(src, pos, line_start, r.hdr, r.prev_mask, cm) {
                return None;
            }
            if r.flags & NF_DOT_LEADING != 0 && (pos + 1 >= n || !is_digit(src[pos + 1])) {
                return None;
            }
            let mut end = scan_number(src_str, pos);
            if r.suffix_mask != NO_MASK
                && end < n
                && has_bit(&cm.masks[r.suffix_mask as usize], src[end])
                && let Some(pat_end) = run_pat(src_str, end, n, r.suffix_pat, cm, None, ps, 0)
            {
                end = pat_end;
            }
            e.emit(pos, end, TokenKind::Number);
            Some((end, r.trans))
        }

        RuleRef::Quoted(sub) => {
            let r = &cm.quoted[sub as usize];
            if !check_rule_hdr(src, pos, line_start, r.hdr, r.prev_mask, cm) {
                return None;
            }
            exec_quoted(src_str, pos, r, e)
        }

        RuleRef::Comment(sub) => {
            let r = &cm.comments[sub as usize];
            if !check_rule_hdr(src, pos, line_start, r.hdr, r.prev_mask, cm) {
                return None;
            }
            if r.flags & CF_BLOCK != 0 {
                if !src[pos..].starts_with(r.open) {
                    return None;
                }
                let end = if r.flags & CF_NESTED != 0 {
                    scan_nested_comment(src, pos + r.open.len(), r.open, r.close_str)
                } else {
                    let after = pos + r.open.len();
                    find_bytes(&src[after..], r.close_str)
                        .map(|idx| after + idx + r.close_str.len())
                        .unwrap_or(n)
                };
                e.emit(pos, end, TokenKind::Comment);
                return Some((end, r.trans));
            }
            for &lit in &r.lits {
                if src[pos..].starts_with(lit) {
                    let end = find_nl(src, pos + lit.len(), n);
                    e.emit(pos, end, TokenKind::Comment);
                    return Some((end, r.trans));
                }
            }
            None
        }

        RuleRef::Pat(sub) => {
            let r = &cm.pats[sub as usize];
            if !check_rule_hdr(src, pos, line_start, r.hdr, r.prev_mask, cm) {
                return None;
            }
            run_pat(src_str, pos, n, r.pat_off, cm, Some(e), ps, 0).map(|end| (end, r.trans))
        }
    }
}
