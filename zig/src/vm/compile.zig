const fmt = @import("format.zig");
const scan = @import("scan.zig");

const scanVM = scan.scanVM;
const BitMask = fmt.BitMask;
const CompiledMode = fmt.CompiledMode;
const CompiledVM = fmt.CompiledVM;
const Emitter = fmt.Emitter;
const FastIdentInfo = fmt.FastIdentInfo;
const FastLitGuard = fmt.FastLitGuard;
const FastQuotedInfo = fmt.FastQuotedInfo;
const FastSingleLit = fmt.FastSingleLit;
const Grammar = fmt.Grammar;
const TokenKind = fmt.TokenKind;
const VMRule = fmt.VMRule;
const VMSpec = fmt.VMSpec;
const VMTrans = fmt.VMTrans;
const VMWordCheck = fmt.VMWordCheck;
const VMWordTrans = fmt.VMWordTrans;
const WordTable = fmt.WordTable;
const act_ident_fast = fmt.act_ident_fast;
const act_ident_simple = fmt.act_ident_simple;
const cf_block = fmt.cf_block;
const cf_has_table = fmt.cf_has_table;
const hasBit = fmt.hasBit;
const hdr_prev_mask = fmt.hdr_prev_mask;
const hdr_trans = fmt.hdr_trans;
const lf_has_next_mask = fmt.lf_has_next_mask;
const makeBitMask = fmt.makeBitMask;
const mf_has_default_kind = fmt.mf_has_default_kind;
const mf_has_default_trans = fmt.mf_has_default_trans;
const mf_has_fast_ident = fmt.mf_has_fast_ident;
const mf_has_fast_quoted = fmt.mf_has_fast_quoted;
const mf_has_ident_guard = fmt.mf_has_ident_guard;
const mf_has_lit_guard = fmt.mf_has_lit_guard;
const mf_has_newline_trans = fmt.mf_has_newline_trans;
const mf_has_fast_num = fmt.mf_has_fast_num;
const nf_has_suffix = fmt.nf_has_suffix;
const op_comment = fmt.op_comment;
const op_lit = fmt.op_lit;
const op_number = fmt.op_number;
const op_pat = fmt.op_pat;
const op_quoted = fmt.op_quoted;
const op_word = fmt.op_word;
const qesc_backslash = fmt.qesc_backslash;
const qesc_backslash_skip = fmt.qesc_backslash_skip;
const qf_esc_mask = fmt.qf_esc_mask;
const qf_has_prefix = fmt.qf_has_prefix;
const qf_multiline = fmt.qf_multiline;
const tr_pop_reconsume = fmt.tr_pop_reconsume;
const tr_push = fmt.tr_push;
const tr_push_ret = fmt.tr_push_ret;
const tr_stay = fmt.tr_stay;
const wf_call_paren = fmt.wf_call_paren;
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

fn compileVMComptime(comptime spec: VMSpec) CompiledVM {
    @setEvalBranchQuota(5_000_000);
    comptime {
        var tables: [spec.tables.len]WordTable = undefined;
        for (spec.tables, 0..) |ts, i| {
            tables[i] = WordTable.initComptime(ts.fold_case, ts.groups);
        }
        const final_tables = tables;

        var masks: [spec.masks.len]BitMask = undefined;
        for (spec.masks, 0..) |ms, i| {
            masks[i] = makeBitMask(ms);
        }
        const final_masks = masks;

        const code = spec.code;
        var p: usize = 0;
        const num_rules: usize = code[p];
        const num_modes: usize = code[p + 1];
        p += 2;

        var rules: [num_rules]VMRule = undefined;
        for (0..num_rules) |i| {
            var r: VMRule = .{};
            r.op = code[p];
            r.hdr = code[p + 1];
            p += 2;
            if ((r.hdr & hdr_prev_mask) != 0) {
                r.prev_mask = final_masks[code[p]];
                p += 1;
            }
            if ((r.hdr & hdr_trans) != 0) {
                r.trans = readTrans(code, &p);
            }

            switch (r.op) {
                op_lit => {
                    r.emit = @fromBackingInt(@intCast(code[p]));
                    r.sub8 = code[p + 1];
                    const cnt: usize = code[p + 2];
                    p += 3;
                    r.lits = readStrSlice(code, &p, spec.strings, cnt);
                    if ((r.sub8 & lf_has_next_mask) != 0) {
                        r.next_mask = final_masks[code[p]];
                        p += 1;
                    }
                },
                op_word => {
                    r.sub8 = code[p];
                    r.cont_mask = final_masks[code[p + 1]];
                    const t_idx = code[p + 2];
                    if (t_idx != 0xff) {
                        r.table_idx = @intCast(t_idx);
                        r.word_trans_fold = spec.tables[t_idx].fold_case;
                    }
                    p += 3;
                    if ((r.sub8 & wf_has_fallback) != 0) {
                        r.fallback_kind = @fromBackingInt(@intCast(code[p]));
                        p += 1;
                    }
                    if ((r.sub8 & wf_has_word_trans) != 0) {
                        r.word_trans = readWordTrans(code, &p, spec.strings);
                    }
                    if ((r.sub8 & wf_has_kind_trans) != 0) {
                        r.kind_trans_kind = @fromBackingInt(@intCast(code[p]));
                        p += 1;
                        r.kind_trans = readTrans(code, &p);
                    }
                    const n_checks: usize = r.sub8 >> 6;
                    r.n_checks = @intCast(n_checks);
                    for (0..n_checks) |j| {
                        const chk_hdr = code[p];
                        const skip_t = code[p + 1];
                        const guard_idx = code[p + 2];
                        const pat_off = @as(u16, code[p + 3]) | (@as(u16, code[p + 4]) << 8);
                        p += 5;
                        r.checks[j] = VMWordCheck{
                            .when = chk_hdr & 3,
                            .kind = @fromBackingInt(@intCast((chk_hdr >> 2) & 0x1f)),
                            .consume = (chk_hdr & 0x80) != 0,
                            .skip_table = if (skip_t == 0xff) -1 else @intCast(skip_t),
                            .guard = final_masks[guard_idx],
                            .pat_off = pat_off,
                        };
                    }
                },
                op_number => {
                    r.sub8 = code[p];
                    p += 1;
                    if ((r.sub8 & nf_has_suffix) != 0) {
                        r.next_mask = final_masks[code[p]];
                        r.pat_off = @as(u16, code[p + 1]) | (@as(u16, code[p + 2]) << 8);
                        p += 3;
                    }
                },
                op_quoted => {
                    r.quote_byte = code[p];
                    r.emit = @fromBackingInt(@intCast(code[p + 1]));
                    r.sub8 = code[p + 2];
                    p += 3;
                    if ((r.sub8 & qf_has_prefix) != 0) {
                        r.open = spec.strings[code[p]];
                        p += 1;
                    }
                },
                op_comment => {
                    r.sub8 = code[p];
                    p += 1;
                    if ((r.sub8 & cf_has_table) != 0) {
                        r.table_idx = @intCast(code[p]);
                        p += 1;
                    }
                    if ((r.sub8 & cf_block) != 0) {
                        r.open = spec.strings[code[p]];
                        r.close_str = spec.strings[code[p + 1]];
                        p += 2;
                    } else {
                        const cnt: usize = code[p];
                        p += 1;
                        r.lits = readStrSlice(code, &p, spec.strings, cnt);
                    }
                },
                op_pat => {
                    r.pat_off = @as(u16, code[p]) | (@as(u16, code[p + 1]) << 8);
                    p += 2;
                },
                else => {},
            }
            rules[i] = r;
        }
        const final_rules = rules;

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
                const r = &final_rules[code[p]];
                p += 1;
                var cont: [256]u8 = @splat(0);
                for (0..256) |b| {
                    if (hasBit(r.cont_mask, @intCast(b))) {
                        cont[b] = 1;
                    }
                }
                var wt_first_mask: BitMask = fmt.empty_mask;
                var non_table_wt_mask: BitMask = fmt.empty_mask;
                var non_table_wt: []const VMWordTrans = &.{};
                for (r.word_trans) |wt| {
                    if (wt.word.len > 0) {
                        const tag = fmt.wtTag(wt.word[0], wt.word[wt.word.len - 1], wt.word.len, r.word_trans_fold);
                        wt_first_mask[tag >> 6] |= @as(u64, 1) << @intCast(tag & 63);
                        const in_table = r.table_idx >= 0 and
                            final_tables[@intCast(r.table_idx)].lookup(wt.word) != .plain;
                        if (!in_table) {
                            non_table_wt_mask[tag >> 6] |= @as(u64, 1) << @intCast(tag & 63);
                            non_table_wt = non_table_wt ++ &[_]VMWordTrans{wt};
                        }
                    }
                }
                const simple = r.n_checks == 0 and
                    r.fallback_kind == .plain and
                    r.trans.op == tr_stay and
                    r.kind_trans.op == tr_stay and
                    non_table_wt.len == 0;
                m.fast_ident = FastIdentInfo{
                    .cont = cont,
                    .table_idx = r.table_idx,
                    .simple = simple,
                    .call_paren = (r.sub8 & wf_call_paren) != 0,
                    .checks = r.checks,
                    .n_checks = r.n_checks,
                    .fallback_kind = r.fallback_kind,
                    .wt_first_mask = wt_first_mask,
                    .word_trans_fold = r.word_trans_fold,
                    .word_trans = r.word_trans,
                    .non_table_wt_mask = non_table_wt_mask,
                    .non_table_word_trans = non_table_wt,
                    .kind_trans_kind = r.kind_trans_kind,
                    .kind_trans = r.kind_trans,
                    .trans = r.trans,
                };
            }
            if ((mflags & mf_has_ident_guard) != 0) {
                m.ident_guard_mask = final_masks[code[p]];
                const cnt: usize = code[p + 1];
                p += 2;
                for (0..cnt) |_| {
                    m.guard_chain[code[p]] = code[p + 1];
                    p += 2;
                }
            }
            if ((mflags & mf_has_lit_guard) != 0) {
                const cnt: usize = code[p];
                p += 1;
                var lgs: [cnt]FastLitGuard = undefined;
                for (0..cnt) |j| {
                    const b = code[p];
                    const mask_idx = code[p + 1];
                    const chain_idx = code[p + 2];
                    const emit: TokenKind = @fromBackingInt(@intCast(code[p + 3]));
                    p += 4;
                    m.guard_chain[b] = @intCast(j);
                    lgs[j] = .{
                        .mask = final_masks[mask_idx],
                        .chain_idx = chain_idx,
                        .emit = emit,
                        .trans = readTrans(code, &p),
                    };
                }
                const final_lgs = lgs;
                m.lit_guards = &final_lgs;
            }
            if ((mflags & mf_has_fast_quoted) != 0) {
                const cnt: usize = code[p];
                p += 1;
                for (0..cnt) |j| {
                    const r_idx = code[p];
                    p += 1;
                    const r = &final_rules[r_idx];
                    const esc_mode = r.sub8 & qf_esc_mask;
                    const multiline = (r.sub8 & qf_multiline) != 0;
                    var stop: [256]u8 = @splat(0);
                    stop[r.quote_byte] = 1;
                    if (esc_mode == qesc_backslash_skip or esc_mode == qesc_backslash) {
                        stop['\\'] = 1;
                    }
                    if (!multiline) stop['\n'] = 1;
                    m.fast_quoted[j] = FastQuotedInfo{
                        .stop = stop,
                        .quote_byte = r.quote_byte,
                        .emit = r.emit,
                        .esc_mode = esc_mode,
                        .multiline = multiline,
                        .trans = r.trans,
                    };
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

            const sl_cnt: usize = code[p];
            p += 1;
            for (0..sl_cnt) |j| {
                const emit: TokenKind = @fromBackingInt(@intCast(code[p]));
                p += 1;
                m.fast_single[j] = FastSingleLit{
                    .emit = emit,
                    .trans = readTrans(code, &p),
                };
            }

            const chain_cnt: usize = code[p];
            p += 1;
            var chains: [chain_cnt][]const u8 = undefined;
            for (0..chain_cnt) |j| {
                const clen: usize = code[p];
                p += 1;
                chains[j] = code[p .. p + clen];
                p += clen;
            }
            const final_chains = chains;
            m.chains = &final_chains;

            var b: usize = 0;
            while (b < 256) {
                const cnt: usize = code[p];
                var val = code[p + 1];
                p += 2;
                if (val == act_ident_fast and m.fast_ident.simple) val = act_ident_simple;
                for (0..cnt) |_| {
                    m.action[b] = val;
                    b += 1;
                }
            }
            modes[mi] = m;
        }
        const final_modes = modes;

        return .{
            .tables = &final_tables,
            .strings = spec.strings,
            .masks = &final_masks,
            .pat_code = spec.pat_code,
            .rules = &final_rules,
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
