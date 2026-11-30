use super::pat::{PatAction, exec_pat_match, run_pat};
use super::quoted::exec_quoted;
use super::{
    BYTE_CC, CF_BLOCK, CF_EMIT_TODO, CF_NESTED, CompiledVM, HDR_AT_LINE_START, HDR_BOUNDARY,
    HDR_PREV_NOT, LF_CASE_INSENSITIVE, LF_HAS_NEXT_MASK, LF_REQUIRE_SPACE_AFTER, NF_DOT_LEADING,
    NF_REQUIRE_NON_IDENT_AFTER, OP_COMMENT, OP_LIT, OP_NUMBER, OP_PAT, OP_QUOTED, OP_WORD, TR_STAY,
    VMRule, VMTrans, WF_BANG_MACRO, WF_CALL_PAREN, WF_HAS_AFTER_PAT, WF_HAS_EXTRA_CONT,
    WF_HAS_KWD_CALL_PAT, WF_HAS_PRE_PAT, WF_REQUIRE_TABLE_HIT, find_nl, has_bit, is_word_space,
    lookup_word_trans, match_prefix, skip_hspace,
};
use crate::cursor::{
    Cursor, emit_comment_with_todo, find_bytes, has_call_paren, is_digit, is_ident_cont,
    scan_number,
};
use crate::{Emitter, TokenKind};

#[allow(clippy::too_many_lines)]
pub(super) fn exec_rule(
    src_str: &str,
    pos: usize,
    line_start: bool,
    r: &VMRule,
    cm: &CompiledVM,
    e: &mut Emitter<'_>,
) -> Option<(usize, VMTrans)> {
    let src = src_str.as_bytes();
    let n = src.len();
    let hdr = r.hdr;
    if hdr & HDR_AT_LINE_START != 0 && !line_start {
        return None;
    }
    if hdr & HDR_PREV_NOT != 0 && pos > 0 && (BYTE_CC[src[pos - 1] as usize] & r.prev_not) != 0 {
        return None;
    }
    if hdr & HDR_BOUNDARY != 0 && pos > 0 && !has_bit(&r.boundary_mask, src[pos - 1]) {
        return None;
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
            let sub = r.sub16;
            let mut end = pos + 1;
            if sub & WF_HAS_EXTRA_CONT != 0 {
                while end < n
                    && ((BYTE_CC[src[end] as usize] & r.cont_cc) != 0
                        || has_bit(&r.extra_cont, src[end]))
                {
                    end += 1;
                }
            } else {
                while end < n && (BYTE_CC[src[end] as usize] & r.cont_cc) != 0 {
                    end += 1;
                }
            }
            if sub & WF_BANG_MACRO != 0 && end < n && src[end] == b'!' {
                e.emit(pos, end + 1, TokenKind::Func);
                return Some((end + 1, r.trans));
            }

            let w = &src[pos..end];
            let mut tr = r.trans;
            let mut kind = TokenKind::Plain;
            if sub & WF_HAS_PRE_PAT != 0 {
                let p = skip_hspace(src, end);
                if p < n
                    && has_bit(&r.pre_guard, src[p])
                    && exec_pat_match(src_str, p, cm, r.pre_pat_off)
                {
                    return Some((end, tr));
                }
            }
            if r.table_idx >= 0 {
                let k = cm.tables[r.table_idx as usize].lookup_bytes(w);
                if k != TokenKind::Plain {
                    if sub & WF_HAS_KWD_CALL_PAT != 0 {
                        let p = skip_hspace(src, end);
                        if p < n
                            && has_bit(&r.kwd_call_guard, src[p])
                            && (r.kwd_call_skip_table < 0
                                || cm.tables[r.kwd_call_skip_table as usize].lookup_bytes(w)
                                    == TokenKind::Plain)
                            && exec_pat_match(src_str, p, cm, r.kwd_call_pat_off)
                        {
                            e.emit(pos, end, TokenKind::Func);
                            return Some((end, tr));
                        }
                    }
                    if k == TokenKind::Keyword && r.kwd_trans.op != TR_STAY {
                        tr = r.kwd_trans;
                    }
                    if !r.word_trans.is_empty()
                        && let Some(wt) = lookup_word_trans(w, &r.word_trans)
                    {
                        tr = wt.trans;
                    }
                    e.emit(pos, end, k);
                    return Some((end, tr));
                }
            }
            if sub & WF_REQUIRE_TABLE_HIT != 0 {
                return None;
            }
            if !r.word_trans.is_empty()
                && let Some(wt) = lookup_word_trans(w, &r.word_trans)
            {
                tr = wt.trans;
            }
            if sub & WF_HAS_AFTER_PAT != 0 {
                let p = skip_hspace(src, end);
                if p < n
                    && has_bit(&r.after_guard, src[p])
                    && exec_pat_match(src_str, p, cm, r.after_pat_off)
                {
                    kind = r.after_kind;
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
            let end = scan_number(src_str, pos);
            if r.sub8 & NF_REQUIRE_NON_IDENT_AFTER != 0
                && end < n
                && (is_ident_cont(src[end]) || src[end] == b'-')
            {
                return None;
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
                    let mut c = Cursor {
                        src: src_str,
                        pos: pos + r.open.len(),
                    };
                    c.scan_nested_comment(
                        std::str::from_utf8(r.open).unwrap_or(""),
                        std::str::from_utf8(r.close_str).unwrap_or(""),
                    );
                    c.pos
                } else {
                    let after = pos + r.open.len();
                    find_bytes(&src[after..], r.close_str)
                        .map(|idx| after + idx + r.close_str.len())
                        .unwrap_or(n)
                };
                if r.sub8 & CF_EMIT_TODO != 0 {
                    emit_comment_with_todo(src_str, pos, end, e);
                } else {
                    e.emit(pos, end, TokenKind::Comment);
                }
                return Some((end, r.trans));
            }
            for &lit in &r.lits {
                if src[pos..].starts_with(lit) {
                    let end = find_nl(src, pos + lit.len(), n);
                    if r.sub8 & CF_EMIT_TODO != 0 {
                        emit_comment_with_todo(src_str, pos, end, e);
                    } else {
                        e.emit(pos, end, TokenKind::Comment);
                    }
                    return Some((end, r.trans));
                }
            }
            None
        }

        OP_PAT => {
            let mut acts = [PatAction::default(); 8];
            run_pat(
                src_str,
                pos,
                n,
                0,
                0,
                r.pat_off,
                cm,
                Some(e),
                Some(&mut acts),
            )
            .map(|end| (end, r.trans))
        }

        _ => None,
    }
}
