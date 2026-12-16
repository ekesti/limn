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
) -> Option<(TokenKind, usize, VMTrans)> {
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
            return Some((chk.kind, if chk.consume { pat_end } else { end }, chk.trans));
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
        && let Some((ck, new_end, chk_tr)) =
            match_word_checks(src_str, w, end, &mut ws_opt, r, WC_BEFORE_TABLE, cm, ps)
    {
        if ck != TokenKind::Plain {
            e.emit_vm(pos, new_end, ck);
        }
        if chk_tr.op != TR_STAY {
            tr = chk_tr;
        }
        return Some((new_end, tr));
    }

    let mut demoted = false;
    if r.table_idx != NO_TABLE {
        let k = cm.tables[r.table_idx as usize].lookup_bytes(w);
        if k != TokenKind::Plain {
            if may_check
                && r.check_phases & CP_ON_TABLE_HIT != 0
                && let Some((ck, new_end, chk_tr)) =
                    match_word_checks(src_str, w, end, &mut ws_opt, r, WC_ON_TABLE_HIT, cm, ps)
            {
                if ck != TokenKind::Plain {
                    e.emit_vm(pos, new_end, ck);
                    if chk_tr.op != TR_STAY {
                        tr = chk_tr;
                    }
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
        && let Some((ck, new_end, chk_tr)) =
            match_word_checks(src_str, w, end, &mut ws_opt, r, WC_ON_FALLBACK, cm, ps)
    {
        end = new_end;
        kind = ck;
        if chk_tr.op != TR_STAY {
            tr = chk_tr;
        }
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

#[cfg(test)]
mod tests {
    use super::super::{
        HDR_TRANS, LF_INLINE_BYTES, MF_HAS_DEFAULT_KIND, MF_SKIP_SPACES, NO_TABLE, OP_LIT, OP_WORD,
        PAT_OP_BYTE, PAT_OP_RET, Pool, TR_POP, TR_PUSH, Table, VMSpec, WC_BEFORE_TABLE, WC_CONSUME,
        WC_HAS_TRANS, WC_NO_SPACE, WC_ON_FALLBACK, WC_ON_TABLE_HIT, WF_HAS_FALLBACK,
        build_vm_grammar,
    };
    use crate::{TokenKind, tokenize};

    #[test]
    fn word_check_trans_and_demotion() {
        static POOL: Pool = Pool::new(
            &[],
            &[b"az", b"\"\"", b"!!", b"<<", b"==", b"??"],
            &[
                PAT_OP_BYTE,
                b'"',
                PAT_OP_RET,
                PAT_OP_BYTE,
                b'!',
                PAT_OP_RET,
                PAT_OP_BYTE,
                b'<',
                PAT_OP_RET,
                PAT_OP_BYTE,
                b'=',
                PAT_OP_RET,
                PAT_OP_BYTE,
                b'?',
                PAT_OP_RET,
            ],
        );
        static TABLES: [Table; 1] = [Table {
            fold_case: false,
            base: 0,
            groups: &[(TokenKind::Keyword as u8, "if call soft")],
        }];
        static CODE: &[u8] = &[
            10,
            5,
            // Rule 0: root opWord (3 checks with trans)
            OP_WORD,
            0,
            3 << 6,
            0,
            0,
            0,
            WC_BEFORE_TABLE | WC_CONSUME | WC_HAS_TRANS,
            TokenKind::String as u8,
            NO_TABLE,
            1,
            0,
            0,
            TR_PUSH,
            1,
            WC_ON_TABLE_HIT | WC_NO_SPACE | WC_HAS_TRANS,
            TokenKind::Func as u8,
            NO_TABLE,
            2,
            3,
            0,
            TR_PUSH,
            2,
            WC_ON_FALLBACK | WC_NO_SPACE | WC_HAS_TRANS,
            TokenKind::Type as u8,
            NO_TABLE,
            3,
            6,
            0,
            TR_PUSH,
            3,
            // Rule 1..7
            OP_LIT,
            HDR_TRANS,
            TR_POP,
            0,
            TokenKind::String as u8,
            LF_INLINE_BYTES,
            1,
            b'"',
            OP_LIT,
            0,
            TokenKind::Operator as u8,
            LF_INLINE_BYTES,
            1,
            b'!',
            OP_LIT,
            HDR_TRANS,
            TR_POP,
            0,
            TokenKind::Operator as u8,
            LF_INLINE_BYTES,
            1,
            b'>',
            OP_LIT,
            0,
            TokenKind::Operator as u8,
            LF_INLINE_BYTES,
            1,
            b'<',
            OP_WORD,
            HDR_TRANS,
            TR_POP,
            0,
            WF_HAS_FALLBACK,
            0,
            0,
            NO_TABLE,
            TokenKind::Property as u8,
            OP_WORD,
            0,
            WF_HAS_FALLBACK,
            0,
            0,
            NO_TABLE,
            TokenKind::Type as u8,
            OP_LIT,
            HDR_TRANS,
            TR_PUSH,
            4,
            TokenKind::Punctuation as u8,
            LF_INLINE_BYTES,
            1,
            b'@',
            // Rule 8: demoteMode opWord (demotion with trans must not fire,
            // followed by check without trans)
            OP_WORD,
            0,
            WF_HAS_FALLBACK | (2 << 6),
            0,
            0,
            0,
            TokenKind::Variable as u8,
            WC_ON_TABLE_HIT | WC_NO_SPACE | WC_HAS_TRANS,
            TokenKind::Plain as u8,
            NO_TABLE,
            4,
            9,
            0,
            TR_PUSH,
            2,
            WC_ON_FALLBACK | WC_NO_SPACE,
            TokenKind::Number as u8,
            NO_TABLE,
            5,
            12,
            0,
            // Rule 9
            OP_LIT,
            HDR_TRANS,
            TR_POP,
            0,
            TokenKind::Operator as u8,
            LF_INLINE_BYTES,
            1,
            b'=',
            // Modes 0..4
            MF_SKIP_SPACES,
            2,
            0,
            7,
            MF_HAS_DEFAULT_KIND,
            TokenKind::String as u8,
            1,
            1,
            MF_SKIP_SPACES | MF_HAS_DEFAULT_KIND,
            TokenKind::Comment as u8,
            2,
            2,
            5,
            MF_SKIP_SPACES,
            3,
            3,
            4,
            6,
            MF_SKIP_SPACES,
            2,
            8,
            9,
        ];
        static SPEC: VMSpec = VMSpec {
            name: "wc-trans-test",
            aliases: &[],
            start_mode: 0,
            pool: &POOL,
            tables: &TABLES,
            embeds: &[],
            code: CODE,
        };

        let g = build_vm_grammar(&SPEC);
        let src = r#"sql"hi" call!x foo<bar> @soft= if"#;
        let got: Vec<(TokenKind, &str)> = tokenize(src, Some(&g), None)
            .into_iter()
            .map(|t| (t.kind, t.text(src)))
            .collect();
        assert_eq!(
            got,
            vec![
                (TokenKind::String, r#"sql"hi""#),
                (TokenKind::Plain, " "),
                (TokenKind::Func, "call"),
                (TokenKind::Operator, "!"),
                (TokenKind::Property, "x"),
                (TokenKind::Plain, " "),
                (TokenKind::Type, "foo"),
                (TokenKind::Operator, "<"),
                (TokenKind::Type, "bar"),
                (TokenKind::Operator, ">"),
                (TokenKind::Plain, " "),
                (TokenKind::Punctuation, "@"),
                (TokenKind::Variable, "soft"),
                (TokenKind::Operator, "="),
                (TokenKind::Plain, " "),
                (TokenKind::Keyword, "if"),
            ]
        );
    }
}
