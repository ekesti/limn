use super::scan::scan_vm;
use super::{
    ACT_IDENT_FAST, ACT_IDENT_SIMPLE, CF_BLOCK, CF_HAS_TABLE, CompiledMode, CompiledVM,
    FastIdentInfo, FastLitGuard, FastQuotedInfo, FastSingleLit, HDR_PREV_MASK, HDR_TRANS,
    LF_HAS_NEXT_MASK, MF_HAS_DEFAULT_KIND, MF_HAS_DEFAULT_TRANS, MF_HAS_FAST_IDENT,
    MF_HAS_FAST_NUM, MF_HAS_FAST_QUOTED, MF_HAS_IDENT_GUARD, MF_HAS_LIT_GUARD,
    MF_HAS_NEWLINE_TRANS, NF_HAS_SUFFIX, OP_COMMENT, OP_LIT, OP_NUMBER, OP_PAT, OP_QUOTED, OP_WORD,
    QF_ESC_MASK, QF_HAS_PREFIX, QF_MULTILINE, TR_POP_RECONSUME, TR_PUSH, TR_PUSH_RET, TR_STAY,
    VMRule, VMSpec, VMTrans, VMWordCheck, VMWordTrans, WF_CALL_PAREN, WF_HAS_FALLBACK,
    WF_HAS_KIND_TRANS, WF_HAS_WORD_TRANS, has_bit, make_bit_mask, token_kind, wt_tag,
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

        if r.hdr & HDR_PREV_MASK != 0 {
            r.prev_mask = masks[code[p] as usize];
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
                r.sub8 = code[p];
                r.cont_mask = masks[code[p + 1] as usize];
                let t_idx = code[p + 2];
                if t_idx != 0xff {
                    r.table_idx = i8::try_from(t_idx).unwrap_or(-1);
                    r.word_trans_fold = spec.tables[t_idx as usize].fold_case;
                }
                p += 3;
                if r.sub8 & WF_HAS_FALLBACK != 0 {
                    r.fallback_kind = token_kind(code[p]);
                    p += 1;
                }
                if r.sub8 & WF_HAS_WORD_TRANS != 0 {
                    r.word_trans = read_word_trans(code, &mut p, spec.strings);
                }
                if r.sub8 & WF_HAS_KIND_TRANS != 0 {
                    r.kind_trans_kind = token_kind(code[p]);
                    p += 1;
                    r.kind_trans = read_trans(code, &mut p);
                }
                r.n_checks = (r.sub8 >> 6) & 3;
                for ci in 0..r.n_checks as usize {
                    let chk_hdr = code[p];
                    let st = code[p + 1];
                    let skip_table = if st == 0xff {
                        -1
                    } else {
                        i8::try_from(st).unwrap_or(-1)
                    };
                    r.checks[ci] = VMWordCheck {
                        when: chk_hdr & 3,
                        kind: token_kind((chk_hdr >> 2) & 0x1f),
                        consume: chk_hdr & 0x80 != 0,
                        skip_table,
                        guard: masks[code[p + 2] as usize],
                        pat_off: u16::from_le_bytes([code[p + 3], code[p + 4]]),
                    };
                    p += 5;
                }
            }
            OP_NUMBER => {
                r.sub8 = code[p];
                p += 1;
                if r.sub8 & NF_HAS_SUFFIX != 0 {
                    r.next_mask = masks[code[p] as usize];
                    r.pat_off = u16::from_le_bytes([code[p + 1], code[p + 2]]);
                    p += 3;
                }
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
                if r.sub8 & CF_HAS_TABLE != 0 {
                    r.table_idx = code[p] as i8;
                    p += 1;
                }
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
            for (b, slot) in cont.iter_mut().enumerate() {
                if has_bit(&r.cont_mask, b as u8) {
                    *slot = 1;
                }
            }
            let mut wt_first_mask = [0u64; 4];
            let mut non_table_wt_mask = [0u64; 4];
            let mut non_table_word_trans = Vec::new();
            for wt in &r.word_trans {
                if let (Some(&b0), Some(&bl)) = (wt.word.first(), wt.word.last()) {
                    let tag = wt_tag(b0, bl, wt.word.len(), r.word_trans_fold);
                    wt_first_mask[(tag >> 6) as usize] |= 1u64 << (tag & 63);
                    let in_table = r.table_idx >= 0
                        && tables[r.table_idx as usize].lookup_bytes(wt.word) != TokenKind::Plain;
                    if !in_table {
                        non_table_wt_mask[(tag >> 6) as usize] |= 1u64 << (tag & 63);
                        non_table_word_trans.push(wt.clone());
                    }
                }
            }
            let simple = r.n_checks == 0
                && r.fallback_kind == TokenKind::Plain
                && r.trans.op == TR_STAY
                && r.kind_trans.op == TR_STAY
                && non_table_word_trans.is_empty();
            m.fast_ident = FastIdentInfo {
                cont,
                table_idx: r.table_idx,
                simple,
                call_paren: r.sub8 & WF_CALL_PAREN != 0,
                n_checks: r.n_checks,
                checks: r.checks,
                fallback_kind: r.fallback_kind,
                wt_first_mask,
                word_trans_fold: r.word_trans_fold,
                word_trans: r.word_trans.clone(),
                non_table_wt_mask,
                non_table_word_trans,
                kind_trans_kind: r.kind_trans_kind,
                kind_trans: r.kind_trans,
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
                    esc_mode: r.sub8 & QF_ESC_MASK,
                    multiline,
                    trans: r.trans,
                };
            }
        }
        if mflags & MF_HAS_FAST_NUM != 0 {
            let nflags = code[p];
            p += 1;
            if nflags & 1 != 0 {
                m.num_trans = read_trans(code, &mut p);
            }
            if nflags & 2 != 0 {
                m.num_suffix_mask = Some(code[p]);
                m.num_suffix_pat = u16::from_le_bytes([code[p + 1], code[p + 2]]);
                p += 3;
            }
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
        start_mode: spec.start_mode,
    };
    Grammar::new(spec.name, spec.aliases, move |src, e| scan_vm(src, &cm, e))
}
