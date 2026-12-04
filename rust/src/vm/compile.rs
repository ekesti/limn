use super::quoted::quote_stop_mask;
use super::scan::scan_vm;
use super::{
    CF_BLOCK, CommentRule, CompiledMode, CompiledVM, EMPTY_MASK, FastLitGuard, FastSingleLit,
    HDR_PREV_MASK, HDR_TRANS, LF_HAS_NEXT_MASK, LitRule, MAX_WORD_CHECKS, MF_HAS_DEFAULT_KIND,
    MF_HAS_DEFAULT_TRANS, MF_HAS_FAST_IDENT, MF_HAS_FAST_NUM, MF_HAS_FAST_QUOTED,
    MF_HAS_IDENT_GUARD, MF_HAS_LIT_GUARD, MF_HAS_NEWLINE_TRANS, NF_HAS_SUFFIX, NO_MASK, NO_OFF,
    NO_RULE, NO_TABLE, NumRule, OP_COMMENT, OP_LIT, OP_NUMBER, OP_PAT, OP_QUOTED, OP_SHARED_REF,
    OP_SHARED_REF_TRANS, OP_WORD, PatRule, QF_HAS_ESC_FLAGS, QF_HAS_PREFIX, QF_MULTILINE,
    QuotedRule, RuleRef, TR_POP_RECONSUME, TR_PUSH, TR_PUSH_RET, TR_STAY, VMSpec, VMTrans,
    VMWordCheck, VMWordTrans, WF_HAS_FALLBACK, WF_HAS_KIND_TRANS, WF_HAS_WORD_TRANS, WordRule,
    wt_tag,
};
use crate::wordtable::{WordGroup, WordTable};
use crate::{Grammar, TokenKind};

fn read_trans(code: &[u8], p: &mut usize) -> VMTrans {
    let mut op = code[*p];
    *p += 1;
    if op == TR_STAY || op == TR_POP_RECONSUME {
        return VMTrans {
            op,
            mode: 0,
            ret_mode: 0xff,
        };
    }
    let mode = code[*p];
    *p += 1;
    let mut ret_mode = 0xffu8;
    if op == TR_PUSH_RET {
        ret_mode = code[*p];
        *p += 1;
        op = TR_PUSH;
    }
    VMTrans { op, mode, ret_mode }
}

fn read_word_trans(code: &[u8], p: &mut usize, strs: &'static [&'static str]) -> Vec<VMWordTrans> {
    let cnt = code[*p] as usize;
    *p += 1;
    let mut out = Vec::with_capacity(cnt);
    for _ in 0..cnt {
        let w = strs[code[*p] as usize].as_bytes();
        *p += 1;
        let trans = read_trans(code, p);
        out.push(VMWordTrans { word: w, trans });
    }
    out
}

#[allow(clippy::too_many_lines)]
pub(crate) fn build_vm_grammar(spec: &'static VMSpec) -> Grammar {
    let tables: Vec<WordTable> = spec
        .tables
        .iter()
        .map(|ts| {
            let groups: Vec<WordGroup> = ts
                .groups
                .iter()
                .map(|&(k, w)| WordGroup {
                    kind: TokenKind::from_u8(k),
                    words: w,
                })
                .collect();
            WordTable::new(ts.fold_case, &groups)
        })
        .collect();

    let pool = spec.pool;
    let masks = pool.compiled_masks();
    let code = spec.code;
    let mut p = 0usize;
    let num_rules = code[p] as usize;
    let num_modes = code[p + 1] as usize;
    p += 2;

    let mut rule_refs = Vec::with_capacity(num_rules);
    let mut lits = Vec::new();
    let mut words = Vec::new();
    let mut nums = Vec::new();
    let mut quoted = Vec::new();
    let mut comments = Vec::new();
    let mut pats = Vec::new();

    for _ in 0..num_rules {
        let mut op = code[p];
        p += 1;
        let (src_code, mut sp, mut trans, has_trans_override) =
            if op == OP_SHARED_REF || op == OP_SHARED_REF_TRANS {
                let off = u16::from_le_bytes([code[p], code[p + 1]]) as usize;
                p += 2;
                let tr = if op == OP_SHARED_REF_TRANS {
                    read_trans(code, &mut p)
                } else {
                    VMTrans::default()
                };
                op = pool.rule_code[off];
                (pool.rule_code, off + 1, tr, true)
            } else {
                (code, p, VMTrans::default(), false)
            };
        let hdr = src_code[sp];
        sp += 1;

        let prev_mask = if hdr & HDR_PREV_MASK != 0 {
            let m = src_code[sp];
            sp += 1;
            m
        } else {
            NO_MASK
        };
        if !has_trans_override && hdr & HDR_TRANS != 0 {
            trans = read_trans(src_code, &mut sp);
        }

        match op {
            OP_LIT => {
                let emit = TokenKind::from_u8(src_code[sp]);
                let flags = src_code[sp + 1];
                let cnt = src_code[sp + 2] as usize;
                sp += 3;
                let mut rule_lits = Vec::with_capacity(cnt);
                for _ in 0..cnt {
                    rule_lits.push(pool.strings[src_code[sp] as usize].as_bytes());
                    sp += 1;
                }
                let next_mask = if flags & LF_HAS_NEXT_MASK != 0 {
                    let m = src_code[sp];
                    sp += 1;
                    m
                } else {
                    NO_MASK
                };
                rule_refs.push(RuleRef::Lit(lits.len() as u8));
                lits.push(LitRule {
                    hdr,
                    prev_mask,
                    emit,
                    flags,
                    next_mask,
                    trans,
                    lits: rule_lits,
                });
            }
            OP_WORD => {
                let flags = src_code[sp];
                let cont_mask = src_code[sp + 1];
                let table_idx = src_code[sp + 2];
                let word_trans_fold =
                    table_idx != NO_TABLE && spec.tables[table_idx as usize].fold_case;
                sp += 3;
                let fallback_kind = if flags & WF_HAS_FALLBACK != 0 {
                    let k = TokenKind::from_u8(src_code[sp]);
                    sp += 1;
                    k
                } else {
                    TokenKind::Plain
                };
                let mut wt_first_mask = EMPTY_MASK;
                let word_trans = if flags & WF_HAS_WORD_TRANS != 0 {
                    let wt_list = read_word_trans(src_code, &mut sp, pool.strings);
                    for wt in &wt_list {
                        if let (Some(&b0), Some(&bl)) = (wt.word.first(), wt.word.last()) {
                            let tag = wt_tag(b0, bl, wt.word.len(), word_trans_fold);
                            wt_first_mask[(tag >> 6) as usize] |= 1u64 << (tag & 63);
                        }
                    }
                    wt_list
                } else {
                    Vec::new()
                };
                let (kind_trans_kind, kind_trans) = if flags & WF_HAS_KIND_TRANS != 0 {
                    let k = TokenKind::from_u8(src_code[sp]);
                    sp += 1;
                    (k, read_trans(src_code, &mut sp))
                } else {
                    (TokenKind::Plain, VMTrans::default())
                };
                let n_checks = (flags >> 6) & 3;
                let mut checks = [VMWordCheck::default(); MAX_WORD_CHECKS];
                for chk in checks.iter_mut().take(n_checks as usize) {
                    let chk_hdr = src_code[sp];
                    *chk = VMWordCheck {
                        when: chk_hdr & 3,
                        kind: TokenKind::from_u8(src_code[sp + 1]),
                        consume: chk_hdr & 4 != 0,
                        no_space: chk_hdr & 8 != 0,
                        skip_table: src_code[sp + 2],
                        guard_mask: src_code[sp + 3],
                        pat_off: u16::from_le_bytes([src_code[sp + 4], src_code[sp + 5]]),
                    };
                    sp += 6;
                }
                rule_refs.push(RuleRef::Word(words.len() as u8));
                words.push(WordRule {
                    hdr,
                    prev_mask,
                    flags,
                    cont_mask,
                    table_idx,
                    fallback_kind,
                    kind_trans_kind,
                    n_checks,
                    trans,
                    kind_trans,
                    word_trans_fold,
                    wt_first_mask,
                    word_trans,
                    checks,
                });
            }
            OP_NUMBER => {
                let flags = src_code[sp];
                sp += 1;
                let (suffix_mask, suffix_pat) = if flags & NF_HAS_SUFFIX != 0 {
                    let m = src_code[sp];
                    let pat = u16::from_le_bytes([src_code[sp + 1], src_code[sp + 2]]);
                    sp += 3;
                    (m, pat)
                } else {
                    (NO_MASK, 0)
                };
                rule_refs.push(RuleRef::Num(nums.len() as u8));
                nums.push(NumRule {
                    hdr,
                    prev_mask,
                    flags,
                    suffix_mask,
                    trans,
                    suffix_pat,
                });
            }
            OP_QUOTED => {
                let quote_byte = src_code[sp];
                let emit = TokenKind::from_u8(src_code[sp + 1]);
                let flags = src_code[sp + 2];
                sp += 3;
                let prefix = if flags & QF_HAS_PREFIX != 0 {
                    let s = pool.strings[src_code[sp] as usize].as_bytes();
                    sp += 1;
                    s
                } else {
                    b""
                };
                let esc_flags = if flags & QF_HAS_ESC_FLAGS != 0 {
                    let f = src_code[sp];
                    sp += 1;
                    f
                } else {
                    0
                };
                rule_refs.push(RuleRef::Quoted(quoted.len() as u8));
                quoted.push(QuotedRule {
                    hdr,
                    prev_mask,
                    quote_byte,
                    emit,
                    flags,
                    esc_flags,
                    stop_mask: quote_stop_mask(quote_byte, flags & QF_MULTILINE != 0),
                    trans,
                    prefix,
                });
            }
            OP_COMMENT => {
                let flags = src_code[sp];
                sp += 1;
                let (open, close_str, rule_lits) = if flags & CF_BLOCK != 0 {
                    let o = pool.strings[src_code[sp] as usize].as_bytes();
                    let c = pool.strings[src_code[sp + 1] as usize].as_bytes();
                    sp += 2;
                    (o, c, Vec::new())
                } else {
                    let cnt = src_code[sp] as usize;
                    sp += 1;
                    let mut v = Vec::with_capacity(cnt);
                    for _ in 0..cnt {
                        v.push(pool.strings[src_code[sp] as usize].as_bytes());
                        sp += 1;
                    }
                    (b"".as_slice(), b"".as_slice(), v)
                };
                rule_refs.push(RuleRef::Comment(comments.len() as u8));
                comments.push(CommentRule {
                    hdr,
                    prev_mask,
                    flags,
                    trans,
                    open,
                    close_str,
                    lits: rule_lits,
                });
            }
            OP_PAT => {
                let pat_off = u16::from_le_bytes([src_code[sp], src_code[sp + 1]]);
                sp += 2;
                rule_refs.push(RuleRef::Pat(pats.len() as u8));
                pats.push(PatRule {
                    hdr,
                    prev_mask,
                    trans,
                    pat_off,
                });
            }
            _ => {}
        }
        if !has_trans_override {
            p = sp;
        }
    }

    let mut fast_single_pool = Vec::new();
    let mut lit_guard_pool = Vec::new();
    let mut chains_pool = Vec::new();
    let mut guard_chain_pool = Vec::new();
    let mut modes: Vec<CompiledMode> = Vec::with_capacity(num_modes);
    for _ in 0..num_modes {
        let mut m = CompiledMode::default();
        let mflags = code[p];
        p += 1;

        if mflags & MF_HAS_DEFAULT_KIND != 0 {
            m.default_kind = TokenKind::from_u8(code[p]);
            p += 1;
        }
        if mflags & MF_HAS_NEWLINE_TRANS != 0 {
            m.newline_tr = read_trans(code, &mut p);
        }
        if mflags & MF_HAS_DEFAULT_TRANS != 0 {
            m.default_tr = read_trans(code, &mut p);
        }
        if mflags & MF_HAS_FAST_IDENT != 0 {
            if let RuleRef::Word(sub) = rule_refs[code[p] as usize] {
                m.fast_ident_idx = sub;
            }
            p += 1;
        }
        if mflags & MF_HAS_IDENT_GUARD != 0 {
            m.ident_guard_mask = code[p];
            let cnt = code[p + 1];
            p += 2;
            if cnt & 0x80 != 0 {
                m.guard_chain_off = modes[(cnt & 0x7f) as usize].guard_chain_off;
            } else {
                let base_off = guard_chain_pool.len();
                m.guard_chain_off = base_off as u16;
                guard_chain_pool.resize(base_off + 256, 0);
                for _ in 0..cnt as usize {
                    guard_chain_pool[base_off + code[p] as usize] = code[p + 1];
                    p += 2;
                }
            }
        }
        if mflags & MF_HAS_LIT_GUARD != 0 {
            let cnt = code[p];
            p += 1;
            if cnt & 0x80 != 0 {
                let base = &modes[(cnt & 0x7f) as usize];
                m.guard_chain_off = base.guard_chain_off;
                m.lit_guards_off = base.lit_guards_off;
            } else {
                if m.guard_chain_off == NO_OFF {
                    m.guard_chain_off = guard_chain_pool.len() as u16;
                    guard_chain_pool.resize(guard_chain_pool.len() + 256, 0);
                }
                let gc_off = m.guard_chain_off as usize;
                m.lit_guards_off = lit_guard_pool.len() as u16;
                lit_guard_pool.reserve(cnt as usize);
                for j in 0..cnt as usize {
                    let b = code[p] as usize;
                    let mask_idx = code[p + 1];
                    let chain_idx = code[p + 2];
                    let emit = TokenKind::from_u8(code[p + 3]);
                    p += 4;
                    guard_chain_pool[gc_off + b] = j as u8;
                    lit_guard_pool.push(FastLitGuard {
                        mask_idx,
                        chain_idx,
                        emit,
                        trans: read_trans(code, &mut p),
                    });
                }
            }
        }
        if mflags & MF_HAS_FAST_QUOTED != 0 {
            let cnt = code[p] as usize;
            p += 1;
            for slot in m.fast_quoted_idx.iter_mut().take(cnt) {
                if let RuleRef::Quoted(sub) = rule_refs[code[p] as usize] {
                    *slot = sub;
                } else {
                    *slot = NO_RULE;
                }
                p += 1;
            }
        }
        if mflags & MF_HAS_FAST_NUM != 0 {
            let nflags = code[p];
            p += 1;
            if nflags & 1 != 0 {
                m.num_trans = read_trans(code, &mut p);
            }
            if nflags & 2 != 0 {
                m.num_suffix_mask = code[p];
                m.num_suffix_pat = u16::from_le_bytes([code[p + 1], code[p + 2]]);
                p += 3;
            }
        }

        let sl_byte = code[p];
        p += 1;
        if sl_byte & 0x80 != 0 {
            m.fast_single_off = modes[(sl_byte & 0x7f) as usize].fast_single_off;
        } else if sl_byte > 0 {
            m.fast_single_off = fast_single_pool.len() as u16;
            fast_single_pool.reserve(sl_byte as usize);
            for _ in 0..sl_byte as usize {
                let emit = TokenKind::from_u8(code[p]);
                p += 1;
                fast_single_pool.push(FastSingleLit {
                    emit,
                    trans: read_trans(code, &mut p),
                });
            }
        }

        let ch_byte = code[p];
        p += 1;
        if ch_byte & 0x80 != 0 {
            m.chains_off = modes[(ch_byte & 0x7f) as usize].chains_off;
        } else if ch_byte > 0 {
            m.chains_off = chains_pool.len() as u16;
            chains_pool.reserve(ch_byte as usize);
            for _ in 0..ch_byte as usize {
                let clen = code[p] as usize;
                p += 1;
                chains_pool.push(&code[p..p + clen]);
                p += clen;
            }
        }

        if code[p] == 0 {
            let base_idx = code[p + 1] as usize;
            let n_patches = code[p + 2] as usize;
            p += 3;
            m.action = modes[base_idx].action;
            for _ in 0..n_patches {
                m.action[code[p] as usize] = code[p + 1];
                p += 2;
            }
        } else {
            let mut b = 0usize;
            while b < 256 {
                let cnt = code[p] as usize;
                let val = code[p + 1];
                p += 2;
                m.action[b..b + cnt].fill(val);
                b += cnt;
            }
        }

        modes.push(m);
    }

    let cm = CompiledVM {
        tables,
        strings: pool.strings,
        masks,
        pat_code: pool.pat_code,
        rule_refs,
        lits,
        words,
        nums,
        quoted,
        comments,
        pats,
        fast_single_pool,
        lit_guard_pool,
        chains_pool,
        guard_chain_pool,
        modes,
        embeds: spec.embeds,
        start_mode: spec.start_mode,
    };
    Grammar::new(spec.name, spec.aliases, move |src, e| scan_vm(src, &cm, e))
}
