use super::scan::scan_vm;
use super::{
    ACT_CHAIN_BASE, ACT_DEFAULT_RUN, ACT_DIRECT_BASE, ACT_EMIT_SINGLE_BASE, ACT_EMIT_TRANS_BASE,
    ACT_GUARD_BASE, ACT_IDENT, ACT_NEWLINE, ACT_POP_RECONSUME, ACT_SKIP_WS, ACT_SKIP_WS_NL,
    BitMask, CF_BLOCK, CP_HAS_ADJ, CP_HAS_WS, CompiledMode, CompiledVM, EMPTY_MASK, FastSingleLit,
    GUARD_HAS_MASK, GUARD_IDENT_FALLBACK, GUARD_OR_LINE_START, GuardEntry, HDR_AT_LINE_START,
    HDR_PREV_MASK, HDR_TRANS, LF_CASE_INSENSITIVE, LF_HAS_NEXT_MASK, LF_INLINE_BYTES,
    LF_REQUIRE_SPACE_AFTER, MAX_DIRECT_RULES, MAX_EMIT_TRANS_SLOTS, MAX_GUARD_SLOTS,
    MF_HAS_DEFAULT_KIND, MF_HAS_DEFAULT_TRANS, MF_HAS_NEWLINE_TRANS, MF_SKIP_SPACES,
    NF_DOT_LEADING, NF_HAS_SUFFIX, NO_MASK, NO_RULE, OP_COMMENT, OP_LIT, OP_NUMBER, OP_PAT,
    OP_QUOTED, OP_WORD, QF_HAS_ESC_FLAGS, QF_HAS_PREFIX, QF_PREFIX_FOLD, QuotedRule, Rule,
    RuleBody, TR_POP_RECONSUME, TR_PUSH, TR_PUSH_RET, TR_SET_RECONSUME, TR_STAY, VMSpec, VMTrans,
    VMWordCheck, VMWordTrans, WC_CONSUME, WC_HAS_TRANS, WC_NO_SPACE, WF_HAS_FALLBACK,
    WF_HAS_KIND_TRANS, WF_HAS_WORD_TRANS, WF_REQUIRE_TABLE_HIT, WordRule, mask_is_empty, set_bit,
    union_mask, wt_tag,
};
use crate::wordtable::{WordGroup, WordTable};
use crate::{Grammar, TokenKind};

struct Reader {
    code: &'static [u8],
    p: usize,
}

impl Reader {
    fn byte(&mut self) -> u8 {
        let b = self.code[self.p];
        self.p += 1;
        b
    }

    fn u16(&mut self) -> u16 {
        let v = u16::from_le_bytes([self.code[self.p], self.code[self.p + 1]]);
        self.p += 2;
        v
    }

    fn slice(&mut self, len: usize) -> &'static [u8] {
        let s = &self.code[self.p..self.p + len];
        self.p += len;
        s
    }

    fn opt_byte(&mut self, cond: bool, default: u8) -> u8 {
        if cond { self.byte() } else { default }
    }

    fn opt_kind(&mut self, cond: bool) -> TokenKind {
        if cond {
            TokenKind::from_u8(self.byte())
        } else {
            TokenKind::Plain
        }
    }

    fn opt_trans(&mut self, cond: bool) -> VMTrans {
        if cond {
            self.trans()
        } else {
            VMTrans::default()
        }
    }

    fn trans(&mut self) -> VMTrans {
        let mut op = self.byte();
        if op == TR_STAY || op == TR_POP_RECONSUME {
            return VMTrans {
                op,
                mode: 0,
                ret_mode: 0xff,
            };
        }
        let mode = self.byte();
        let ret_mode = self.opt_byte(op == TR_PUSH_RET, 0xff);
        if op == TR_PUSH_RET {
            op = TR_PUSH;
        }
        VMTrans { op, mode, ret_mode }
    }
}

fn collect_table_groups(specs: &[super::Table], idx: usize, out: &mut Vec<WordGroup>) {
    let ts = &specs[idx];
    if ts.base > 0 {
        collect_table_groups(specs, (ts.base - 1) as usize, out);
    }
    for &(k, w) in ts.groups {
        out.push(WordGroup {
            kind: TokenKind::from_u8(k),
            words: w,
        });
    }
}

#[inline]
fn for_each_fold(b: u8, fold: bool, mut f: impl FnMut(u8)) {
    f(b);
    if fold {
        if b.is_ascii_lowercase() {
            f(b - 32);
        } else if b.is_ascii_uppercase() {
            f(b + 32);
        }
    }
}

#[inline]
fn for_each_mask_byte(mask: &BitMask, mut f: impl FnMut(u8)) {
    for (wi, &word) in mask.iter().enumerate() {
        let mut w = word;
        let base = (wi << 6) as u8;
        while w != 0 {
            f(base + w.trailing_zeros() as u8);
            w &= w - 1;
        }
    }
}

#[inline]
const fn same_byte(a: u8, b: u8, fold: bool) -> bool {
    if fold {
        a.eq_ignore_ascii_case(&b)
    } else {
        a == b
    }
}

fn single_lit_info(r: &Rule, b: u8, allow_fold: bool) -> Option<(TokenKind, VMTrans)> {
    let RuleBody::Lit {
        emit, flags, lits, ..
    } = &r.body
    else {
        return None;
    };
    let disallowed = if allow_fold {
        LF_REQUIRE_SPACE_AFTER | LF_HAS_NEXT_MASK
    } else {
        LF_CASE_INSENSITIVE | LF_REQUIRE_SPACE_AFTER | LF_HAS_NEXT_MASK
    };
    if r.hdr & (HDR_AT_LINE_START | HDR_PREV_MASK) != 0 || flags & disallowed != 0 {
        return None;
    }
    let fold = allow_fold && (flags & LF_CASE_INSENSITIVE != 0);
    let mut found = false;
    for &s in lits {
        if !s.is_empty() && same_byte(s[0], b, fold) {
            if !allow_fold && s.len() > 1 {
                return None;
            }
            if s.len() == 1 {
                found = true;
            }
        }
    }
    found.then_some((*emit, r.trans))
}

fn is_fast_ident(r: &Rule, words: &[WordRule]) -> bool {
    let RuleBody::Word(sub) = r.body else {
        return false;
    };
    r.hdr & (HDR_AT_LINE_START | HDR_PREV_MASK) == 0
        && words[sub as usize].flags & WF_REQUIRE_TABLE_HIT == 0
}

fn rule_second_bytes(r: &Rule, b: u8, masks: &[BitMask]) -> Option<BitMask> {
    let mut out = EMPTY_MASK;
    match &r.body {
        RuleBody::Lit {
            flags,
            next_mask,
            lits,
            ..
        } => {
            if flags & LF_REQUIRE_SPACE_AFTER != 0 {
                return None;
            }
            let fold = flags & LF_CASE_INSENSITIVE != 0;
            for &s in lits {
                if s.is_empty() || !same_byte(s[0], b, fold) {
                    continue;
                }
                if s.len() >= 2 {
                    for_each_fold(s[1], fold, |c| set_bit(&mut out, c));
                } else if *next_mask != NO_MASK {
                    union_mask(&mut out, &masks[*next_mask as usize]);
                } else {
                    return None;
                }
            }
            (!mask_is_empty(&out)).then_some(out)
        }
        RuleBody::Num { flags, .. } if flags & NF_DOT_LEADING != 0 && b == b'.' => {
            for d in b'0'..=b'9' {
                set_bit(&mut out, d);
            }
            Some(out)
        }
        RuleBody::Quoted(q) => {
            let fold = q.flags & QF_PREFIX_FOLD != 0;
            if q.prefix.is_empty() || !same_byte(q.prefix[0], b, fold) {
                return None;
            }
            if q.prefix.len() >= 2 {
                for_each_fold(q.prefix[1], fold, |c| set_bit(&mut out, c));
            } else {
                set_bit(&mut out, q.quote_byte);
            }
            Some(out)
        }
        RuleBody::Comment {
            flags, open, lits, ..
        } => {
            if flags & CF_BLOCK != 0 {
                if open.len() < 2 || open[0] != b {
                    return None;
                }
                set_bit(&mut out, open[1]);
                return Some(out);
            }
            for &s in lits {
                if s.first() == Some(&b) {
                    set_bit(&mut out, *s.get(1)?);
                }
            }
            (!mask_is_empty(&out)).then_some(out)
        }
        _ => None,
    }
}

fn register_cands(
    cands: &mut [Vec<u8>; 256],
    rules: &[Rule],
    words: &[WordRule],
    masks: &[BitMask],
    r_idx: u8,
) {
    let mut add = |b: u8| {
        let cs = &mut cands[b as usize];
        if let Some(&last) = cs.last()
            && (last == r_idx || single_lit_info(&rules[last as usize], b, true).is_some())
        {
            return;
        }
        cs.push(r_idx);
    };
    match &rules[r_idx as usize].body {
        RuleBody::Lit { flags, lits, .. } => {
            let fold = flags & LF_CASE_INSENSITIVE != 0;
            for &s in lits {
                if let Some(&b0) = s.first() {
                    for_each_fold(b0, fold, &mut add);
                }
            }
        }
        RuleBody::Word(sub) => {
            for_each_mask_byte(&masks[words[*sub as usize].start_mask as usize], add);
        }
        RuleBody::Num { flags, .. } => {
            if flags & NF_DOT_LEADING != 0 {
                add(b'.');
            } else {
                for b in b'0'..=b'9' {
                    add(b);
                }
            }
        }
        RuleBody::Quoted(q) => {
            if let Some(&b0) = q.prefix.first() {
                for_each_fold(b0, q.flags & QF_PREFIX_FOLD != 0, add);
            } else {
                add(q.quote_byte);
            }
        }
        RuleBody::Comment {
            flags, open, lits, ..
        } => {
            if flags & CF_BLOCK != 0 {
                if let Some(&b0) = open.first() {
                    add(b0);
                }
            } else {
                for &s in lits {
                    if let Some(&b0) = s.first() {
                        add(b0);
                    }
                }
            }
        }
        RuleBody::Pat { first_mask, .. } => for_each_mask_byte(&masks[*first_mask as usize], add),
    }
}

fn decode_rules(
    rd: &mut Reader,
    num_rules: usize,
    spec: &'static VMSpec,
    masks: &[BitMask],
) -> (Vec<Rule>, Vec<WordRule>, Vec<VMWordCheck>) {
    let strings = spec.pool.strings;
    let mut rules = Vec::with_capacity(num_rules);
    let mut words = Vec::new();
    let mut word_checks = Vec::new();

    for _ in 0..num_rules {
        let op = rd.byte();
        let hdr = rd.byte();
        let prev_mask = rd.opt_byte(hdr & HDR_PREV_MASK != 0, NO_MASK);
        let trans = rd.opt_trans(hdr & HDR_TRANS != 0);

        let body = match op {
            OP_LIT => {
                let (emit, flags, cnt) =
                    (TokenKind::from_u8(rd.byte()), rd.byte(), rd.byte() as usize);
                let lits = if flags & LF_INLINE_BYTES != 0 {
                    let raw = rd.slice(cnt);
                    (0..cnt).map(|k| &raw[k..k + 1]).collect()
                } else {
                    (0..cnt)
                        .map(|_| strings[rd.byte() as usize].as_bytes())
                        .collect()
                };
                let next_mask = rd.opt_byte(flags & LF_HAS_NEXT_MASK != 0, NO_MASK);
                RuleBody::Lit {
                    emit,
                    flags,
                    next_mask,
                    lits,
                }
            }
            OP_WORD => {
                let (flags, start_mask, cont_mask, table_idx) =
                    (rd.byte(), rd.byte(), rd.byte(), rd.byte());
                let word_trans_fold = spec
                    .tables
                    .get(table_idx as usize)
                    .is_some_and(|t| t.fold_case);
                let fallback_kind = rd.opt_kind(flags & WF_HAS_FALLBACK != 0);
                let mut wt_first_mask = EMPTY_MASK;
                let word_trans = if flags & WF_HAS_WORD_TRANS != 0 {
                    let cnt = rd.byte() as usize;
                    (0..cnt)
                        .map(|_| {
                            let w = strings[rd.byte() as usize].as_bytes();
                            let tr = rd.trans();
                            if let (Some(&b0), Some(&bl)) = (w.first(), w.last()) {
                                set_bit(
                                    &mut wt_first_mask,
                                    wt_tag(b0, bl, w.len(), word_trans_fold),
                                );
                            }
                            VMWordTrans { word: w, trans: tr }
                        })
                        .collect()
                } else {
                    Vec::new()
                };
                let has_kt = flags & WF_HAS_KIND_TRANS != 0;
                let (kind_trans_kind, kind_trans) = (rd.opt_kind(has_kt), rd.opt_trans(has_kt));
                let checks_len = (flags >> 6) & 3;
                let checks_off = word_checks.len() as u16;
                let (mut check_phases, mut check_adj_mask, mut check_ws_mask) =
                    (0u8, EMPTY_MASK, EMPTY_MASK);
                for _ in 0..checks_len {
                    let ch = rd.byte();
                    let (when, consume, no_space) =
                        (ch & 3, ch & WC_CONSUME != 0, ch & WC_NO_SPACE != 0);
                    let kind = TokenKind::from_u8(rd.byte());
                    let (skip_table, guard_mask, pat_off) = (rd.byte(), rd.byte(), rd.u16());
                    let trans = rd.opt_trans(ch & WC_HAS_TRANS != 0);
                    check_phases |= 1 << when;
                    if consume || no_space {
                        check_phases |= CP_HAS_ADJ;
                        union_mask(&mut check_adj_mask, &masks[guard_mask as usize]);
                    } else {
                        check_phases |= CP_HAS_WS;
                        union_mask(&mut check_ws_mask, &masks[guard_mask as usize]);
                    }
                    word_checks.push(VMWordCheck {
                        when,
                        kind,
                        consume,
                        no_space,
                        skip_table,
                        guard_mask,
                        pat_off,
                        trans,
                    });
                }
                let sub = words.len() as u8;
                words.push(WordRule {
                    flags,
                    start_mask,
                    cont_mask,
                    table_idx,
                    fallback_kind,
                    kind_trans_kind,
                    trans,
                    kind_trans,
                    word_trans_fold,
                    wt_first_mask,
                    word_trans,
                    checks_off,
                    checks_len,
                    check_phases,
                    check_adj_mask,
                    check_ws_mask,
                });
                RuleBody::Word(sub)
            }
            OP_NUMBER => {
                let flags = rd.byte();
                let has_suf = flags & NF_HAS_SUFFIX != 0;
                let suffix_mask = rd.opt_byte(has_suf, NO_MASK);
                let suffix_pat = if has_suf { rd.u16() } else { 0 };
                RuleBody::Num {
                    flags,
                    suffix_mask,
                    suffix_pat,
                }
            }
            OP_QUOTED => {
                let (quote_byte, emit, flags) =
                    (rd.byte(), TokenKind::from_u8(rd.byte()), rd.byte());
                let prefix = if flags & QF_HAS_PREFIX != 0 {
                    strings[rd.byte() as usize].as_bytes()
                } else {
                    b""
                };
                let esc_flags = rd.opt_byte(flags & QF_HAS_ESC_FLAGS != 0, 0);
                RuleBody::Quoted(QuotedRule {
                    quote_byte,
                    emit,
                    flags,
                    esc_flags,
                    trans,
                    prefix,
                })
            }
            OP_COMMENT => {
                let flags = rd.byte();
                let (open, close_str, lits) = if flags & CF_BLOCK != 0 {
                    (
                        strings[rd.byte() as usize].as_bytes(),
                        strings[rd.byte() as usize].as_bytes(),
                        Vec::new(),
                    )
                } else {
                    let cnt = rd.byte() as usize;
                    (
                        &b""[..],
                        &b""[..],
                        (0..cnt)
                            .map(|_| strings[rd.byte() as usize].as_bytes())
                            .collect(),
                    )
                };
                RuleBody::Comment {
                    flags,
                    open,
                    close_str,
                    lits,
                }
            }
            OP_PAT => RuleBody::Pat {
                first_mask: rd.byte(),
                pat_off: rd.u16(),
            },
            _ => unreachable!("invalid VMOp {op}"),
        };
        rules.push(Rule {
            hdr,
            prev_mask,
            trans,
            body,
        });
    }
    (rules, words, word_checks)
}

fn intern_capped<T: PartialEq>(pool: &mut Vec<T>, base: usize, cap: usize, val: T) -> Option<u8> {
    if let Some(pos) = pool[base..].iter().position(|x| *x == val) {
        return Some(pos as u8);
    }
    let idx = pool.len() - base;
    if idx >= cap {
        return None;
    }
    pool.push(val);
    Some(idx as u8)
}

fn intern_vec<T: PartialEq>(pool: &mut Vec<T>, base: usize, val: T) -> u8 {
    intern_capped(pool, base, usize::MAX, val).unwrap()
}

pub(crate) fn build_vm_grammar(spec: &'static VMSpec) -> Grammar {
    let tables: Vec<WordTable> = (0..spec.tables.len())
        .map(|i| {
            let mut groups = Vec::new();
            collect_table_groups(spec.tables, i, &mut groups);
            WordTable::new(spec.tables[i].fold_case, &groups)
        })
        .collect();

    let pool = spec.pool;
    let masks = pool.compiled_masks();
    let mut rd = Reader {
        code: spec.code,
        p: 0,
    };
    let num_rules = rd.byte() as usize;
    let num_modes = rd.byte() as usize;
    let (rules, words, word_checks_pool) = decode_rules(&mut rd, num_rules, spec, masks);

    let mut fast_single_pool = Vec::new();
    let mut guard_pool = Vec::new();
    let mut chains_pool: Vec<Vec<u8>> = Vec::new();
    let mut modes = Vec::with_capacity(num_modes);

    for _ in 0..num_modes {
        let mflags = rd.byte();
        let skip_spaces = mflags & MF_SKIP_SPACES != 0;
        let default_kind = rd.opt_kind(mflags & MF_HAS_DEFAULT_KIND != 0);
        let newline_tr = rd.opt_trans(mflags & MF_HAS_NEWLINE_TRANS != 0);
        let default_tr = rd.opt_trans(mflags & MF_HAS_DEFAULT_TRANS != 0);
        let n_mode_rules = rd.byte() as usize;
        let rule_ids = rd.slice(n_mode_rules);

        let mut cands: [Vec<u8>; 256] = std::array::from_fn(|_| Vec::new());
        for &r_idx in rule_ids {
            register_cands(&mut cands, &rules, &words, masks, r_idx);
        }

        // Pick fast-ident rule: prefer clean len==1, fallback to last after
        // atLineStart-only prefix (Python).
        let fast_ident_rule = cands
            .iter()
            .find_map(|cs| {
                (cs.len() == 1 && is_fast_ident(&rules[cs[0] as usize], &words)).then(|| cs[0])
            })
            .or_else(|| {
                cands.iter().find_map(|cs| {
                    let &last = cs.last()?;
                    (is_fast_ident(&rules[last as usize], &words)
                        && cs[..cs.len() - 1]
                            .iter()
                            .all(|&r| rules[r as usize].hdr & HDR_AT_LINE_START != 0))
                    .then_some(last)
                })
            })
            .unwrap_or(NO_RULE);
        let fast_ident_idx = match rules.get(fast_ident_rule as usize).map(|r| &r.body) {
            Some(&RuleBody::Word(sub)) => sub,
            _ => NO_RULE,
        };

        let merge_ws_nl =
            skip_spaces && cands[b'\n' as usize].is_empty() && newline_tr.op == TR_STAY;
        let (fast_single_off, guards_off, chains_off) = (
            fast_single_pool.len() as u16,
            guard_pool.len() as u16,
            chains_pool.len() as u16,
        );

        let empty_act = if matches!(default_tr.op, TR_POP_RECONSUME | TR_SET_RECONSUME) {
            ACT_POP_RECONSUME
        } else {
            ACT_DEFAULT_RUN
        };
        let mut action = [empty_act; 256];
        if skip_spaces {
            let ws_act = if merge_ws_nl {
                ACT_SKIP_WS_NL
            } else {
                ACT_SKIP_WS
            };
            for b in *b" \t\r" {
                action[b as usize] = ws_act;
            }
        }
        action[b'\n' as usize] = if merge_ws_nl {
            ACT_SKIP_WS_NL
        } else if newline_tr.op == TR_STAY
            && default_kind != TokenKind::Plain
            && default_tr.op == TR_STAY
        {
            ACT_DEFAULT_RUN
        } else {
            ACT_NEWLINE
        };

        for (bi, cs) in cands.iter().enumerate() {
            if cs.is_empty() {
                continue;
            }
            let b = bi as u8;
            let chain_act = |chains: &mut Vec<Vec<u8>>, slice: &[u8]| {
                ACT_CHAIN_BASE + intern_vec(chains, chains_off as usize, slice.to_vec())
            };
            action[bi] = if cs.len() == 1 {
                let r_idx = cs[0];
                if r_idx == fast_ident_rule {
                    ACT_IDENT
                } else if let Some((emit, trans)) =
                    single_lit_info(&rules[r_idx as usize], b, false)
                {
                    if trans.op == TR_STAY && emit != TokenKind::Plain {
                        ACT_EMIT_SINGLE_BASE + emit as u8
                    } else if let Some(slot) = intern_capped(
                        &mut fast_single_pool,
                        fast_single_off as usize,
                        MAX_EMIT_TRANS_SLOTS,
                        FastSingleLit { emit, trans },
                    ) {
                        ACT_EMIT_TRANS_BASE + slot
                    } else if (r_idx as usize) < MAX_DIRECT_RULES {
                        ACT_DIRECT_BASE + r_idx
                    } else {
                        chain_act(&mut chains_pool, cs)
                    }
                } else if (r_idx as usize) < MAX_DIRECT_RULES {
                    ACT_DIRECT_BASE + r_idx
                } else {
                    chain_act(&mut chains_pool, cs)
                }
            } else {
                let last = *cs.last().unwrap();
                let fb = if last == fast_ident_rule {
                    Some((GUARD_IDENT_FALLBACK, TokenKind::Plain, VMTrans::default()))
                } else {
                    single_lit_info(&rules[last as usize], b, false).map(|(em, tr)| (0, em, tr))
                };
                let mut guard_act = None;
                if let Some((mut g_flags, emit, trans)) = fb {
                    let (mut g_mask, mut ok) = (EMPTY_MASK, true);
                    for &p_idx in &cs[..cs.len() - 1] {
                        let pr = &rules[p_idx as usize];
                        if pr.hdr & HDR_AT_LINE_START != 0 {
                            g_flags |= GUARD_OR_LINE_START;
                        } else if let Some(m2) = rule_second_bytes(pr, b, masks) {
                            if !mask_is_empty(&m2) {
                                g_flags |= GUARD_HAS_MASK;
                                union_mask(&mut g_mask, &m2);
                            }
                        } else {
                            ok = false;
                            break;
                        }
                    }
                    if ok {
                        let chain_idx = intern_vec(
                            &mut chains_pool,
                            chains_off as usize,
                            cs[..cs.len() - 1].to_vec(),
                        );
                        guard_act = intern_capped(
                            &mut guard_pool,
                            guards_off as usize,
                            MAX_GUARD_SLOTS,
                            GuardEntry {
                                mask: g_mask,
                                chain_idx,
                                flags: g_flags,
                                emit,
                                trans,
                            },
                        )
                        .map(|slot| ACT_GUARD_BASE + slot);
                    }
                }
                guard_act.unwrap_or_else(|| chain_act(&mut chains_pool, cs))
            };
        }

        let (mut default_stop_cnt, mut default_stops) = (0u8, [0u8; 3]);
        if default_tr.op == TR_STAY {
            let mut non_def = 0usize;
            for (bi, &a) in action.iter().enumerate() {
                if a != ACT_DEFAULT_RUN {
                    if non_def < 3 {
                        default_stops[non_def] = bi as u8;
                    }
                    non_def += 1;
                    if non_def > 3 {
                        break;
                    }
                }
            }
            if non_def > 0 && non_def <= 3 {
                default_stop_cnt = non_def as u8;
            }
        }

        modes.push(CompiledMode {
            action,
            default_kind,
            newline_tr,
            default_tr,
            fast_ident_idx,
            default_stop_cnt,
            default_stops,
            fast_single_off,
            guards_off,
            chains_off,
        });
    }

    let cm = CompiledVM {
        tables,
        strings: pool.strings,
        masks,
        pat_code: pool.pat_code,
        rules,
        words,
        word_checks_pool,
        fast_single_pool,
        guard_pool,
        chains_pool,
        modes,
        embeds: spec.embeds,
        start_mode: spec.start_mode,
    };
    Grammar::new(spec.name, spec.aliases, move |src, e| scan_vm(src, &cm, e))
}
