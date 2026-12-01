use super::pat::{PatScratch, eval_word_check, run_pat};
use super::quoted::exec_quoted;
use super::{
    CF_BLOCK, CF_NESTED, CompiledVM, HDR_AT_LINE_START, HDR_PREV_INVERT, HDR_PREV_MASK,
    LF_CASE_INSENSITIVE, LF_HAS_NEXT_MASK, LF_REQUIRE_SPACE_AFTER, NF_DOT_LEADING, NF_HAS_SUFFIX,
    OP_COMMENT, OP_LIT, OP_NUMBER, OP_PAT, OP_QUOTED, OP_WORD, TR_STAY, VMRule, VMTrans,
    WC_BEFORE_TABLE, WC_ON_FALLBACK, WC_ON_TABLE_HIT, WF_CALL_PAREN, WF_REQUIRE_TABLE_HIT, find_nl,
    has_bit, is_word_space, lookup_word_trans, match_prefix,
};
use crate::cursor::{
    emit_span_with_table, find_bytes, has_call_paren, is_digit, scan_nested_comment, scan_number,
};
use crate::{Emitter, TokenKind};

#[allow(clippy::too_many_arguments, clippy::too_many_lines)]
pub(super) fn exec_rule(
    src_str: &str,
    pos: usize,
    line_start: bool,
    r: &VMRule,
    cm: &CompiledVM,
    e: &mut Emitter<'_>,
    ps: &mut PatScratch,
) -> Option<(usize, VMTrans)> {
    let src = src_str.as_bytes();
    let n = src.len();
    let hdr = r.hdr;
    if hdr & HDR_AT_LINE_START != 0 && !line_start {
        return None;
    }
    if hdr & HDR_PREV_MASK != 0 && pos > 0 {
        let hit = has_bit(&r.prev_mask, src[pos - 1]);
        if (hdr & HDR_PREV_INVERT != 0) == hit {
            return None;
        }
    }

    match r.op {
        OP_LIT => {
            let fold = r.sub8 & LF_CASE_INSENSITIVE != 0;
            let req_space = r.sub8 & LF_REQUIRE_SPACE_AFTER != 0;
            let has_next = r.sub8 & LF_HAS_NEXT_MASK != 0;
            for &lit in &r.lits {
                if match_prefix(src, pos, lit, fold) {
                    let end = pos + lit.len();
                    if req_space && end < n && !is_word_space(src[end]) {
                        continue;
                    }
                    if has_next && (end >= n || !has_bit(&r.next_mask, src[end])) {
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

        OP_WORD => {
            let sub = r.sub8;
            let mut end = pos + 1;
            while end < n && has_bit(&r.cont_mask, src[end]) {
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
                            && cm.tables[chk.skip_table as usize].lookup_bytes(w)
                                != TokenKind::Plain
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
                            && let Some(wt) = lookup_word_trans(w, &r.word_trans, r.word_trans_fold)
                        {
                            tr = wt.trans;
                        }
                        e.emit(pos, end, k);
                        return Some((end, tr));
                    }
                }
            }
            if sub & WF_REQUIRE_TABLE_HIT != 0 {
                return None;
            }
            if !demoted
                && !r.word_trans.is_empty()
                && let Some(wt) = lookup_word_trans(w, &r.word_trans, r.word_trans_fold)
            {
                tr = wt.trans;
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
            if kind == TokenKind::Plain && sub & WF_CALL_PAREN != 0 && has_call_paren(src_str, end)
            {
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

        OP_NUMBER => {
            if r.sub8 & NF_DOT_LEADING != 0 && (pos + 1 >= n || !is_digit(src[pos + 1])) {
                return None;
            }
            let mut end = scan_number(src_str, pos);
            if r.sub8 & NF_HAS_SUFFIX != 0
                && end < n
                && has_bit(&r.next_mask, src[end])
                && let Some(pat_end) = run_pat(src_str, end, n, r.pat_off, cm, None, ps, 0)
            {
                end = pat_end;
            }
            e.emit(pos, end, TokenKind::Number);
            Some((end, r.trans))
        }

        OP_QUOTED => exec_quoted(src_str, pos, r, e),

        OP_COMMENT => {
            if r.sub8 & CF_BLOCK != 0 {
                if !src[pos..].starts_with(r.open) {
                    return None;
                }
                let end = if r.sub8 & CF_NESTED != 0 {
                    scan_nested_comment(src, pos + r.open.len(), r.open, r.close_str)
                } else {
                    let after = pos + r.open.len();
                    find_bytes(&src[after..], r.close_str)
                        .map(|idx| after + idx + r.close_str.len())
                        .unwrap_or(n)
                };
                if r.table_idx >= 0 {
                    emit_span_with_table(
                        src_str,
                        pos,
                        end,
                        TokenKind::Comment,
                        &cm.tables[r.table_idx as usize],
                        e,
                    );
                } else {
                    e.emit(pos, end, TokenKind::Comment);
                }
                return Some((end, r.trans));
            }
            for &lit in &r.lits {
                if src[pos..].starts_with(lit) {
                    let end = find_nl(src, pos + lit.len(), n);
                    if r.table_idx >= 0 {
                        emit_span_with_table(
                            src_str,
                            pos,
                            end,
                            TokenKind::Comment,
                            &cm.tables[r.table_idx as usize],
                            e,
                        );
                    } else {
                        e.emit(pos, end, TokenKind::Comment);
                    }
                    return Some((end, r.trans));
                }
            }
            None
        }

        OP_PAT => run_pat(src_str, pos, n, r.pat_off, cm, Some(e), ps, 0).map(|end| (end, r.trans)),

        _ => None,
    }
}
