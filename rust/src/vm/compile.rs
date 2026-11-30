use super::scan::scan_vm;
use super::{
    ACT_IDENT_FAST, ACT_IDENT_SIMPLE, BYTE_CC, CF_BLOCK, CompiledMode, CompiledVM, FastIdentInfo,
    FastLitGuard, FastQuotedInfo, FastSingleLit, HDR_BOUNDARY, HDR_PREV_NOT, HDR_TRANS,
    LF_HAS_NEXT_MASK, MF_HAS_DEFAULT_KIND, MF_HAS_DEFAULT_TRANS, MF_HAS_FAST_IDENT,
    MF_HAS_FAST_QUOTED, MF_HAS_IDENT_GUARD, MF_HAS_LIT_GUARD, MF_HAS_NEWLINE_TRANS,
    MF_HAS_NUM_TRANS, OP_COMMENT, OP_LIT, OP_NUMBER, OP_PAT, OP_QUOTED, OP_WORD, QF_COLON_KEY,
    QF_ESCAPES, QF_HAS_PREFIX, QF_MULTILINE, QF_RAW, TR_POP_RECONSUME, TR_PUSH, TR_PUSH_RET,
    TR_STAY, VMRule, VMSpec, VMTrans, VMWordTrans, WF_BANG_MACRO, WF_CALL_PAREN, WF_HAS_AFTER_PAT,
    WF_HAS_EXTRA_CONT, WF_HAS_EXTRA_START, WF_HAS_FALLBACK, WF_HAS_KWD_CALL_PAT, WF_HAS_PRE_PAT,
    WF_HAS_WORD_TRANS, has_bit, make_bit_mask, token_kind,
};
use crate::{Grammar, TokenKind, WordGroup, WordTable};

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

fn read_word_trans(
    code: &[u8],
    p: &mut usize,
    strs: &'static [&'static str],
) -> (Vec<VMWordTrans>, VMTrans) {
    let cnt = code[*p] as usize;
    *p += 1;
    let mut out = Vec::with_capacity(cnt);
    let mut kwd_tr = VMTrans::default();
    for _ in 0..cnt {
        let w = strs[code[*p] as usize].as_bytes();
        *p += 1;
        let trans = read_trans(code, p);
        if w == b"*" {
            kwd_tr = trans;
        } else {
            out.push(VMWordTrans { word: w, trans });
        }
    }
    (out, kwd_tr)
}

#[allow(clippy::too_many_lines)]
pub fn build_vm_grammar(spec: &'static VMSpec) -> Grammar {
    let tables: Vec<WordTable> = spec
        .tables
        .iter()
        .map(|ts| {
            let groups: Vec<WordGroup> = ts
                .groups
                .iter()
                .map(|&(k, w)| WordGroup {
                    kind: token_kind(k),
                    words: w,
                })
                .collect();
            WordTable::new(ts.fold_case, &groups)
        })
        .collect();

    let masks: Vec<[u64; 4]> = spec.masks.iter().map(|m| make_bit_mask(m)).collect();
    let code = spec.code;
    let mut p = 0usize;
    let num_rules = code[p] as usize;
    let num_modes = code[p + 1] as usize;
    p += 2;

    let mut rules = Vec::with_capacity(num_rules);
    for _ in 0..num_rules {
        let mut r = VMRule {
            op: code[p],
            hdr: code[p + 1],
            ..VMRule::default()
        };
        p += 2;

        if r.hdr & HDR_PREV_NOT != 0 {
            r.prev_not = code[p];
            p += 1;
        }
        if r.hdr & HDR_BOUNDARY != 0 {
            r.boundary_mask = masks[code[p] as usize];
            p += 1;
        }
        if r.hdr & HDR_TRANS != 0 {
            r.trans = read_trans(code, &mut p);
        }

        match r.op {
            OP_LIT => {
                r.emit = token_kind(code[p]);
                r.sub8 = code[p + 1];
                let cnt = code[p + 2] as usize;
                p += 3;
                r.lits = Vec::with_capacity(cnt);
                for _ in 0..cnt {
                    r.lits.push(spec.strings[code[p] as usize].as_bytes());
                    p += 1;
                }
                if r.sub8 & LF_HAS_NEXT_MASK != 0 {
                    r.next_mask = masks[code[p] as usize];
                    p += 1;
                }
            }
            OP_WORD => {
                r.sub16 = u16::from_le_bytes([code[p], code[p + 1]]);
                r.cont_cc = code[p + 3];
                let t_idx = code[p + 4];
                if t_idx != 0xff {
                    r.table_idx = i8::try_from(t_idx).unwrap_or(-1);
                }
                p += 5;
                if r.sub16 & WF_HAS_EXTRA_START != 0 {
                    p += 1;
                }
                if r.sub16 & WF_HAS_EXTRA_CONT != 0 {
                    r.extra_cont = masks[code[p] as usize];
                    p += 1;
                }
                if r.sub16 & WF_HAS_FALLBACK != 0 {
                    r.fallback_kind = token_kind(code[p]);
                    p += 1;
                }
                if r.sub16 & WF_HAS_WORD_TRANS != 0 {
                    let (wt, kt) = read_word_trans(code, &mut p, spec.strings);
                    r.word_trans = wt;
                    r.kwd_trans = kt;
                }
                if r.sub16 & WF_HAS_PRE_PAT != 0 {
                    r.pre_guard = masks[code[p] as usize];
                    r.pre_pat_off = u16::from_le_bytes([code[p + 1], code[p + 2]]);
                    p += 3;
                }
                if r.sub16 & WF_HAS_AFTER_PAT != 0 {
                    r.after_kind = token_kind(code[p]);
                    r.after_guard = masks[code[p + 1] as usize];
                    r.after_pat_off = u16::from_le_bytes([code[p + 2], code[p + 3]]);
                    p += 4;
                }
                if r.sub16 & WF_HAS_KWD_CALL_PAT != 0 {
                    r.kwd_call_skip_table = i8::try_from(code[p]).unwrap_or(-1);
                    r.kwd_call_guard = masks[code[p + 1] as usize];
                    r.kwd_call_pat_off = u16::from_le_bytes([code[p + 2], code[p + 3]]);
                    p += 4;
                }
            }
            OP_NUMBER => {
                r.sub8 = code[p];
                p += 1;
            }
            OP_QUOTED => {
                r.quote_byte = code[p];
                r.emit = token_kind(code[p + 1]);
                r.sub8 = code[p + 2];
                p += 3;
                if r.sub8 & QF_HAS_PREFIX != 0 {
                    r.open = spec.strings[code[p] as usize].as_bytes();
                    p += 1;
                }
            }
            OP_COMMENT => {
                r.sub8 = code[p];
                p += 1;
                if r.sub8 & CF_BLOCK != 0 {
                    r.open = spec.strings[code[p] as usize].as_bytes();
                    r.close_str = spec.strings[code[p + 1] as usize].as_bytes();
                    p += 2;
                } else {
                    let cnt = code[p] as usize;
                    p += 1;
                    r.lits = Vec::with_capacity(cnt);
                    for _ in 0..cnt {
                        r.lits.push(spec.strings[code[p] as usize].as_bytes());
                        p += 1;
                    }
                }
            }
            OP_PAT => {
                r.pat_off = u16::from_le_bytes([code[p], code[p + 1]]);
                p += 2;
            }
            _ => {}
        }
        rules.push(r);
    }

    let mut modes = Vec::with_capacity(num_modes);
    for _ in 0..num_modes {
        let mut m = CompiledMode::default();
        let mflags = code[p];
        p += 1;

        if mflags & MF_HAS_DEFAULT_KIND != 0 {
            m.default_kind = token_kind(code[p]);
            p += 1;
        }
        if mflags & MF_HAS_NEWLINE_TRANS != 0 {
            m.newline_tr = read_trans(code, &mut p);
        }
        if mflags & MF_HAS_DEFAULT_TRANS != 0 {
            m.default_tr = read_trans(code, &mut p);
        }
        if mflags & MF_HAS_FAST_IDENT != 0 {
            let r = &rules[code[p] as usize];
            p += 1;
            let mut cont = [0u8; 256];
            let has_extra = r.sub16 & WF_HAS_EXTRA_CONT != 0;
            for b in 0..256usize {
                if (BYTE_CC[b] & r.cont_cc) != 0 || (has_extra && has_bit(&r.extra_cont, b as u8)) {
                    cont[b] = 1;
                }
            }
            let mut wt_first_mask = [0u64; 4];
            let mut non_table_wt_mask = [0u64; 4];
            let mut non_table_word_trans = Vec::new();
            for wt in &r.word_trans {
                if let Some(&b0) = wt.word.first() {
                    wt_first_mask[(b0 >> 6) as usize] |= 1u64 << (b0 & 63);
                    let in_table = r.table_idx >= 0
                        && tables[r.table_idx as usize].lookup_bytes(wt.word) != TokenKind::Plain;
                    if !in_table {
                        non_table_wt_mask[(b0 >> 6) as usize] |= 1u64 << (b0 & 63);
                        non_table_word_trans.push(wt.clone());
                    }
                }
            }
            let simple = (r.sub16 & (WF_HAS_PRE_PAT | WF_HAS_AFTER_PAT | WF_HAS_KWD_CALL_PAT)) == 0
                && r.fallback_kind == TokenKind::Plain
                && r.trans.op == TR_STAY
                && r.kwd_trans.op == TR_STAY
                && non_table_word_trans.is_empty();
            m.fast_ident = FastIdentInfo {
                cont,
                table_idx: r.table_idx,
                simple,
                bang_macro: r.sub16 & WF_BANG_MACRO != 0,
                call_paren: r.sub16 & WF_CALL_PAREN != 0,
                has_pre_pat: r.sub16 & WF_HAS_PRE_PAT != 0,
                has_after_pat: r.sub16 & WF_HAS_AFTER_PAT != 0,
                has_kwd_call_pat: r.sub16 & WF_HAS_KWD_CALL_PAT != 0,
                pre_guard: r.pre_guard,
                after_guard: r.after_guard,
                after_kind: r.after_kind,
                kwd_call_guard: r.kwd_call_guard,
                pre_pat_off: r.pre_pat_off,
                after_pat_off: r.after_pat_off,
                kwd_call_pat_off: r.kwd_call_pat_off,
                kwd_call_skip_table: r.kwd_call_skip_table,
                fallback_kind: r.fallback_kind,
                wt_first_mask,
                word_trans: r.word_trans.clone(),
                non_table_wt_mask,
                non_table_word_trans,
                kwd_trans: r.kwd_trans,
                trans: r.trans,
            };
        }
        if mflags & MF_HAS_IDENT_GUARD != 0 {
            m.ident_guard_mask = masks[code[p] as usize];
            let cnt = code[p + 1] as usize;
            p += 2;
            for _ in 0..cnt {
                m.guard_chain[code[p] as usize] = code[p + 1];
                p += 2;
            }
        }
        if mflags & MF_HAS_LIT_GUARD != 0 {
            let cnt = code[p] as usize;
            p += 1;
            m.lit_guards.reserve(cnt);
            for j in 0..cnt {
                let b = code[p] as usize;
                let mask_idx = code[p + 1] as usize;
                let chain_idx = code[p + 2];
                let emit = token_kind(code[p + 3]);
                p += 4;
                m.guard_chain[b] = j as u8;
                m.lit_guards.push(FastLitGuard {
                    mask: masks[mask_idx],
                    chain_idx,
                    emit,
                    trans: read_trans(code, &mut p),
                });
            }
        }
        if mflags & MF_HAS_FAST_QUOTED != 0 {
            let cnt = code[p] as usize;
            p += 1;
            for slot in m.fast_quoted.iter_mut().take(cnt) {
                let r_idx = code[p];
                p += 1;
                let r = &rules[r_idx as usize];
                let multiline = r.sub8 & QF_MULTILINE != 0;
                let mut stop = [0u8; 256];
                stop[r.quote_byte as usize] = 1;
                stop[b'\\' as usize] = 1;
                if !multiline {
                    stop[b'\n' as usize] = 1;
                }
                *slot = FastQuotedInfo {
                    stop,
                    quote_byte: r.quote_byte,
                    emit: r.emit,
                    multiline,
                    raw: r.sub8 & QF_RAW != 0,
                    escapes: r.sub8 & QF_ESCAPES != 0,
                    colon_key: r.sub8 & QF_COLON_KEY != 0,
                    trans: r.trans,
                };
            }
        }
        if mflags & MF_HAS_NUM_TRANS != 0 {
            m.num_trans = read_trans(code, &mut p);
        }

        let sl_cnt = code[p] as usize;
        p += 1;
        for slot in m.fast_single.iter_mut().take(sl_cnt) {
            let emit = token_kind(code[p]);
            p += 1;
            *slot = FastSingleLit {
                emit,
                trans: read_trans(code, &mut p),
            };
        }

        let chain_cnt = code[p] as usize;
        p += 1;
        m.chains.reserve(chain_cnt);
        for _ in 0..chain_cnt {
            let clen = code[p] as usize;
            p += 1;
            m.chains.push(&code[p..p + clen]);
            p += clen;
        }

        let mut b = 0usize;
        while b < 256 {
            let cnt = code[p] as usize;
            let mut val = code[p + 1];
            p += 2;
            if val == ACT_IDENT_FAST && m.fast_ident.simple {
                val = ACT_IDENT_SIMPLE;
            }
            m.action[b..b + cnt].fill(val);
            b += cnt;
        }

        modes.push(m);
    }

    let cm = CompiledVM {
        tables,
        strings: spec.strings,
        masks,
        pat_code: spec.pat_code,
        rules,
        modes,
        embeds: spec.embeds,
    };
    Grammar::new(spec.name, spec.aliases, move |src, e| scan_vm(src, &cm, e))
}
