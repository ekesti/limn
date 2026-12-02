const fmt = @import("format.zig");
const quoted = @import("quoted.zig");
const scan = @import("scan.zig");

const scanVM = scan.scanVM;
const quoteStopMask = quoted.quoteStopMask;
const BitMask = fmt.BitMask;
const CommentRule = fmt.CommentRule;
const CompiledMode = fmt.CompiledMode;
const CompiledPool = fmt.CompiledPool;
const CompiledVM = fmt.CompiledVM;
const Emitter = fmt.Emitter;
const FastLitGuard = fmt.FastLitGuard;
const FastSingleLit = fmt.FastSingleLit;
const Grammar = fmt.Grammar;
const LitRule = fmt.LitRule;
const NumRule = fmt.NumRule;
const PatRule = fmt.PatRule;
const PoolSpec = fmt.PoolSpec;
const QuotedRule = fmt.QuotedRule;
const RuleRef = fmt.RuleRef;
const TokenKind = fmt.TokenKind;
const VMSpec = fmt.VMSpec;
const VMTrans = fmt.VMTrans;
const VMWordCheck = fmt.VMWordCheck;
const VMWordTrans = fmt.VMWordTrans;
const WordRule = fmt.WordRule;
const WordTable = fmt.WordTable;
const cf_block = fmt.cf_block;
const hdr_prev_mask = fmt.hdr_prev_mask;
const hdr_trans = fmt.hdr_trans;
const lf_has_next_mask = fmt.lf_has_next_mask;
const makeBitMask = fmt.makeBitMask;
const mf_has_default_kind = fmt.mf_has_default_kind;
const mf_has_default_trans = fmt.mf_has_default_trans;
const mf_has_fast_ident = fmt.mf_has_fast_ident;
const mf_has_fast_num = fmt.mf_has_fast_num;
const mf_has_fast_quoted = fmt.mf_has_fast_quoted;
const mf_has_ident_guard = fmt.mf_has_ident_guard;
const mf_has_lit_guard = fmt.mf_has_lit_guard;
const mf_has_newline_trans = fmt.mf_has_newline_trans;
const nf_has_suffix = fmt.nf_has_suffix;
const no_mask = fmt.no_mask;
const op_comment = fmt.op_comment;
const op_lit = fmt.op_lit;
const op_number = fmt.op_number;
const op_pat = fmt.op_pat;
const op_quoted = fmt.op_quoted;
const op_shared_ref = fmt.op_shared_ref;
const op_shared_ref_trans = fmt.op_shared_ref_trans;
const op_word = fmt.op_word;
const qf_has_prefix = fmt.qf_has_prefix;
const qf_multiline = fmt.qf_multiline;
const tr_pop_reconsume = fmt.tr_pop_reconsume;
const tr_push = fmt.tr_push;
const tr_push_ret = fmt.tr_push_ret;
const tr_stay = fmt.tr_stay;
const wf_has_fallback = fmt.wf_has_fallback;
const wf_has_kind_trans = fmt.wf_has_kind_trans;
const wf_has_word_trans = fmt.wf_has_word_trans;

fn readTrans(comptime code: []const u8, comptime p: *usize) VMTrans {
    comptime var op = code[p.*];
    p.* += 1;
    if (op == tr_stay or op == tr_pop_reconsume) {
        return .{ .op = op };
    }
    const mode = code[p.*];
    p.* += 1;
    comptime var ret_mode: u8 = 0xff;
    if (op == tr_push_ret) {
        ret_mode = code[p.*];
        p.* += 1;
        op = tr_push;
    }
    return .{ .op = op, .mode = mode, .ret_mode = ret_mode };
}

fn readWordTrans(
    comptime code: []const u8,
    comptime p: *usize,
    comptime strs: []const []const u8,
) []const VMWordTrans {
    const cnt: usize = code[p.*];
    p.* += 1;
    comptime var out: [cnt]VMWordTrans = undefined;
    inline for (0..cnt) |i| {
        const w = strs[code[p.*]];
        p.* += 1;
        out[i] = .{ .word = w, .trans = readTrans(code, p) };
    }
    const final = out;
    return &final;
}

fn readStrSlice(
    comptime code: []const u8,
    comptime p: *usize,
    comptime strs: []const []const u8,
    comptime cnt: usize,
) []const []const u8 {
    comptime var out: [cnt][]const u8 = undefined;
    inline for (0..cnt) |i| {
        out[i] = strs[code[p.*]];
        p.* += 1;
    }
    const final = out;
    return &final;
}

pub fn compilePoolComptime(comptime spec: PoolSpec) CompiledPool {
    @setEvalBranchQuota(5_000_000);
    comptime {
        var masks: [spec.masks.len]BitMask = undefined;
        for (spec.masks, 0..) |ms, i| {
            masks[i] = makeBitMask(ms);
        }
        const final_masks = masks;
        return .{
            .strings = spec.strings,
            .masks = &final_masks,
            .pat_code = spec.pat_code,
            .rule_code = spec.rule_code,
        };
    }
}

fn compileVMComptime(comptime spec: VMSpec) CompiledVM {
    @setEvalBranchQuota(5_000_000);
    comptime {
        const pool = spec.pool;
        var tables: [spec.tables.len]WordTable = undefined;
        for (spec.tables, 0..) |ts, i| {
            tables[i] = WordTable.initComptime(ts.fold_case, ts.groups);
        }
        const final_tables = tables;

        const code = spec.code;
        var p: usize = 0;
        const num_rules: usize = code[p];
        const num_modes: usize = code[p + 1];
        p += 2;

        var rule_refs: [num_rules]RuleRef = undefined;
        var lits_buf: [num_rules]LitRule = undefined;
        var words_buf: [num_rules]WordRule = undefined;
        var nums_buf: [num_rules]NumRule = undefined;
        var quoted_buf: [num_rules]QuotedRule = undefined;
        var comments_buf: [num_rules]CommentRule = undefined;
        var pats_buf: [num_rules]PatRule = undefined;
        var n_lits: usize = 0;
        var n_words: usize = 0;
        var n_nums: usize = 0;
        var n_quoted: usize = 0;
        var n_comments: usize = 0;
        var n_pats: usize = 0;

        for (0..num_rules) |i| {
            var op = code[p];
            p += 1;
            var src_code: []const u8 = code;
            var sp: usize = p;
            var trans: VMTrans = .{};
            var has_trans_override = false;
            if (op == op_shared_ref or op == op_shared_ref_trans) {
                sp = @as(usize, code[p]) | (@as(usize, code[p + 1]) << 8);
                p += 2;
                if (op == op_shared_ref_trans) {
                    trans = readTrans(code, &p);
                }
                has_trans_override = true;
                src_code = pool.rule_code;
                op = src_code[sp];
                sp += 1;
            }
            const hdr = src_code[sp];
            sp += 1;
            var prev_mask: u8 = no_mask;
            if ((hdr & hdr_prev_mask) != 0) {
                prev_mask = src_code[sp];
                sp += 1;
            }
            if (!has_trans_override and (hdr & hdr_trans) != 0) {
                trans = readTrans(src_code, &sp);
            }

            switch (op) {
                op_lit => {
                    const emit: TokenKind = @fromBackingInt(@intCast(src_code[sp]));
                    const flags = src_code[sp + 1];
                    const cnt: usize = src_code[sp + 2];
                    sp += 3;
                    const rule_lits = readStrSlice(src_code, &sp, pool.strings, cnt);
                    var next_mask: u8 = no_mask;
                    if ((flags & lf_has_next_mask) != 0) {
                        next_mask = src_code[sp];
                        sp += 1;
                    }
                    rule_refs[i] = .{ .op = op_lit, .sub = @intCast(n_lits) };
                    lits_buf[n_lits] = .{
                        .hdr = hdr,
                        .prev_mask = prev_mask,
                        .emit = emit,
                        .flags = flags,
                        .next_mask = next_mask,
                        .trans = trans,
                        .lits = rule_lits,
                    };
                    n_lits += 1;
                },
                op_word => {
                    var r: WordRule = .{
                        .hdr = hdr,
                        .prev_mask = prev_mask,
                        .flags = src_code[sp],
                        .cont_mask = src_code[sp + 1],
                        .trans = trans,
                    };
                    const t_idx = src_code[sp + 2];
                    if (t_idx != 0xff) {
                        r.table_idx = @intCast(t_idx);
                        r.word_trans_fold = spec.tables[t_idx].fold_case;
                    }
                    sp += 3;
                    if ((r.flags & wf_has_fallback) != 0) {
                        r.fallback_kind = @fromBackingInt(@intCast(src_code[sp]));
                        sp += 1;
                    }
                    if ((r.flags & wf_has_word_trans) != 0) {
                        r.word_trans = readWordTrans(src_code, &sp, pool.strings);
                        for (r.word_trans) |wt| {
                            if (wt.word.len > 0) {
                                const tag = fmt.wtTag(wt.word[0], wt.word[wt.word.len - 1], wt.word.len, r.word_trans_fold);
                                r.wt_first_mask[tag >> 6] |= @as(u64, 1) << @intCast(tag & 63);
                            }
                        }
                    }
                    if ((r.flags & wf_has_kind_trans) != 0) {
                        r.kind_trans_kind = @fromBackingInt(@intCast(src_code[sp]));
                        sp += 1;
                        r.kind_trans = readTrans(src_code, &sp);
                    }
                    const n_checks: usize = r.flags >> 6;
                    r.n_checks = @intCast(n_checks);
                    for (0..n_checks) |j| {
                        const chk_hdr = src_code[sp];
                        const kind_id = src_code[sp + 1];
                        const skip_t = src_code[sp + 2];
                        const guard_idx = src_code[sp + 3];
                        const pat_off = @as(u16, src_code[sp + 4]) | (@as(u16, src_code[sp + 5]) << 8);
                        sp += 6;
                        r.checks[j] = VMWordCheck{
                            .when = chk_hdr & 3,
                            .kind = @fromBackingInt(@intCast(kind_id)),
                            .consume = (chk_hdr & 4) != 0,
                            .no_space = (chk_hdr & 8) != 0,
                            .skip_table = if (skip_t == 0xff) -1 else @intCast(skip_t),
                            .guard_mask = guard_idx,
                            .pat_off = pat_off,
                        };
                    }
                    rule_refs[i] = .{ .op = op_word, .sub = @intCast(n_words) };
                    words_buf[n_words] = r;
                    n_words += 1;
                },
                op_number => {
                    var r: NumRule = .{
                        .hdr = hdr,
                        .prev_mask = prev_mask,
                        .flags = src_code[sp],
                        .trans = trans,
                    };
                    sp += 1;
                    if ((r.flags & nf_has_suffix) != 0) {
                        r.suffix_mask = src_code[sp];
                        r.suffix_pat = @as(u16, src_code[sp + 1]) | (@as(u16, src_code[sp + 2]) << 8);
                        sp += 3;
                    }
                    rule_refs[i] = .{ .op = op_number, .sub = @intCast(n_nums) };
                    nums_buf[n_nums] = r;
                    n_nums += 1;
                },
                op_quoted => {
                    const q_byte = src_code[sp];
                    const emit: TokenKind = @fromBackingInt(@intCast(src_code[sp + 1]));
                    const flags = src_code[sp + 2];
                    sp += 3;
                    var prefix: []const u8 = "";
                    if ((flags & qf_has_prefix) != 0) {
                        prefix = pool.strings[src_code[sp]];
                        sp += 1;
                    }
                    rule_refs[i] = .{ .op = op_quoted, .sub = @intCast(n_quoted) };
                    quoted_buf[n_quoted] = .{
                        .hdr = hdr,
                        .prev_mask = prev_mask,
                        .quote_byte = q_byte,
                        .emit = emit,
                        .flags = flags,
                        .stop_mask = quoteStopMask(q_byte, (flags & qf_multiline) != 0),
                        .trans = trans,
                        .prefix = prefix,
                    };
                    n_quoted += 1;
                },
                op_comment => {
                    var r: CommentRule = .{
                        .hdr = hdr,
                        .prev_mask = prev_mask,
                        .flags = src_code[sp],
                        .trans = trans,
                    };
                    sp += 1;
                    if ((r.flags & cf_block) != 0) {
                        r.open = pool.strings[src_code[sp]];
                        r.close_str = pool.strings[src_code[sp + 1]];
                        sp += 2;
                    } else {
                        const cnt: usize = src_code[sp];
                        sp += 1;
                        r.lits = readStrSlice(src_code, &sp, pool.strings, cnt);
                    }
                    rule_refs[i] = .{ .op = op_comment, .sub = @intCast(n_comments) };
                    comments_buf[n_comments] = r;
                    n_comments += 1;
                },
                op_pat => {
                    const pat_off = @as(u16, src_code[sp]) | (@as(u16, src_code[sp + 1]) << 8);
                    sp += 2;
                    rule_refs[i] = .{ .op = op_pat, .sub = @intCast(n_pats) };
                    pats_buf[n_pats] = .{
                        .hdr = hdr,
                        .prev_mask = prev_mask,
                        .trans = trans,
                        .pat_off = pat_off,
                    };
                    n_pats += 1;
                },
                else => {},
            }
            if (!has_trans_override) {
                p = sp;
            }
        }
        const final_rule_refs = rule_refs;
        const final_lits: [n_lits]LitRule = lits_buf[0..n_lits].*;
        const final_words: [n_words]WordRule = words_buf[0..n_words].*;
        const final_nums: [n_nums]NumRule = nums_buf[0..n_nums].*;
        const final_quoted: [n_quoted]QuotedRule = quoted_buf[0..n_quoted].*;
        const final_comments: [n_comments]CommentRule = comments_buf[0..n_comments].*;
        const final_pats: [n_pats]PatRule = pats_buf[0..n_pats].*;

        var modes: [num_modes]CompiledMode = undefined;
        for (0..num_modes) |mi| {
            var m: CompiledMode = .{};
            const mflags = code[p];
            p += 1;
            if ((mflags & mf_has_default_kind) != 0) {
                m.default_kind = @fromBackingInt(@intCast(code[p]));
                p += 1;
            }
            if ((mflags & mf_has_newline_trans) != 0) {
                m.newline_tr = readTrans(code, &p);
            }
            if ((mflags & mf_has_default_trans) != 0) {
                m.default_tr = readTrans(code, &p);
            }
            if ((mflags & mf_has_fast_ident) != 0) {
                m.fast_ident_idx = final_rule_refs[code[p]].sub;
                p += 1;
            }
            if ((mflags & (mf_has_ident_guard | mf_has_lit_guard)) != 0) {
                var inherited_gc = false;
                var gc: [256]u8 = @splat(0);
                if ((mflags & mf_has_ident_guard) != 0) {
                    m.ident_guard_mask = code[p];
                    const cnt = code[p + 1];
                    p += 2;
                    if ((cnt & 0x80) != 0) {
                        m.guard_chain = modes[cnt & 0x7f].guard_chain;
                        inherited_gc = true;
                    } else {
                        for (0..cnt) |_| {
                            gc[code[p]] = code[p + 1];
                            p += 2;
                        }
                    }
                }
                if ((mflags & mf_has_lit_guard) != 0) {
                    const cnt = code[p];
                    p += 1;
                    if ((cnt & 0x80) != 0) {
                        const base = modes[cnt & 0x7f];
                        m.guard_chain = base.guard_chain;
                        m.lit_guards = base.lit_guards;
                        inherited_gc = true;
                    } else {
                        var lgs: [cnt]FastLitGuard = undefined;
                        for (0..cnt) |j| {
                            const b = code[p];
                            const mask_idx = code[p + 1];
                            const chain_idx = code[p + 2];
                            const emit: TokenKind = @fromBackingInt(@intCast(code[p + 3]));
                            p += 4;
                            gc[b] = @intCast(j);
                            lgs[j] = .{
                                .mask_idx = mask_idx,
                                .chain_idx = chain_idx,
                                .emit = emit,
                                .trans = readTrans(code, &p),
                            };
                        }
                        const final_lgs = lgs;
                        m.lit_guards = &final_lgs;
                    }
                }
                if (!inherited_gc) {
                    const final_gc = gc;
                    m.guard_chain = &final_gc;
                }
            }
            if ((mflags & mf_has_fast_quoted) != 0) {
                const cnt: usize = code[p];
                p += 1;
                for (0..cnt) |j| {
                    m.fast_quoted_idx[j] = final_rule_refs[code[p]].sub;
                    p += 1;
                }
            }
            if ((mflags & mf_has_fast_num) != 0) {
                const nflags = code[p];
                p += 1;
                if ((nflags & 1) != 0) {
                    m.num_trans = readTrans(code, &p);
                }
                if ((nflags & 2) != 0) {
                    m.num_suffix_mask = code[p];
                    m.num_suffix_pat = @as(u16, code[p + 1]) | (@as(u16, code[p + 2]) << 8);
                    p += 3;
                }
            }

            const sl_byte = code[p];
            p += 1;
            if ((sl_byte & 0x80) != 0) {
                m.fast_single = modes[sl_byte & 0x7f].fast_single;
            } else if (sl_byte > 0) {
                const sl_cnt: usize = sl_byte;
                var sls: [sl_cnt]FastSingleLit = undefined;
                for (0..sl_cnt) |j| {
                    const emit: TokenKind = @fromBackingInt(@intCast(code[p]));
                    p += 1;
                    sls[j] = FastSingleLit{
                        .emit = emit,
                        .trans = readTrans(code, &p),
                    };
                }
                const final_sls = sls;
                m.fast_single = &final_sls;
            }

            const ch_byte = code[p];
            p += 1;
            if ((ch_byte & 0x80) != 0) {
                m.chains = modes[ch_byte & 0x7f].chains;
            } else if (ch_byte > 0) {
                const chain_cnt: usize = ch_byte;
                var chains: [chain_cnt][]const u8 = undefined;
                for (0..chain_cnt) |j| {
                    const clen: usize = code[p];
                    p += 1;
                    chains[j] = code[p .. p + clen];
                    p += clen;
                }
                const final_chains = chains;
                m.chains = &final_chains;
            }

            if (code[p] == 0) {
                const base_idx: usize = code[p + 1];
                const n_patches: usize = code[p + 2];
                p += 3;
                m.action = modes[base_idx].action;
                for (0..n_patches) |_| {
                    m.action[code[p]] = code[p + 1];
                    p += 2;
                }
            } else {
                var b: usize = 0;
                while (b < 256) {
                    const cnt: usize = code[p];
                    const val = code[p + 1];
                    p += 2;
                    for (0..cnt) |_| {
                        m.action[b] = val;
                        b += 1;
                    }
                }
            }
            modes[mi] = m;
        }
        const final_modes = modes;

        return .{
            .tables = &final_tables,
            .strings = pool.strings,
            .masks = pool.masks,
            .pat_code = pool.pat_code,
            .rule_refs = &final_rule_refs,
            .lits = &final_lits,
            .words = &final_words,
            .nums = &final_nums,
            .quoted = &final_quoted,
            .comments = &final_comments,
            .pats = &final_pats,
            .modes = &final_modes,
            .embeds = spec.embeds,
            .start_mode = spec.start_mode,
        };
    }
}

pub fn makeVMGrammar(comptime spec: VMSpec) Grammar {
    const compiled = comptime compileVMComptime(spec);
    return Grammar.init(spec.name, struct {
        fn scan(src: []const u8, e: *Emitter) void {
            scanVM(src, &compiled, e);
        }
    }.scan, spec.aliases);
}
