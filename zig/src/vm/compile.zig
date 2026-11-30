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
const VMWordTrans = fmt.VMWordTrans;
const WordTable = fmt.WordTable;
const act_ident_fast = fmt.act_ident_fast;
const act_ident_simple = fmt.act_ident_simple;
const byte_cc = fmt.byte_cc;
const cf_block = fmt.cf_block;
const hasBit = fmt.hasBit;
const hdr_boundary = fmt.hdr_boundary;
const hdr_prev_not = fmt.hdr_prev_not;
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
const mf_has_num_trans = fmt.mf_has_num_trans;
const op_comment = fmt.op_comment;
const op_lit = fmt.op_lit;
const op_number = fmt.op_number;
const op_pat = fmt.op_pat;
const op_quoted = fmt.op_quoted;
const op_word = fmt.op_word;
const qf_colon_key = fmt.qf_colon_key;
const qf_escapes = fmt.qf_escapes;
const qf_has_prefix = fmt.qf_has_prefix;
const qf_multiline = fmt.qf_multiline;
const qf_raw = fmt.qf_raw;
const tr_pop_reconsume = fmt.tr_pop_reconsume;
const tr_push = fmt.tr_push;
const tr_push_ret = fmt.tr_push_ret;
const tr_stay = fmt.tr_stay;
const wf_bang_macro = fmt.wf_bang_macro;
const wf_call_paren = fmt.wf_call_paren;
const wf_has_after_pat = fmt.wf_has_after_pat;
const wf_has_extra_cont = fmt.wf_has_extra_cont;
const wf_has_extra_start = fmt.wf_has_extra_start;
const wf_has_fallback = fmt.wf_has_fallback;
const wf_has_kwd_call_pat = fmt.wf_has_kwd_call_pat;
const wf_has_pre_pat = fmt.wf_has_pre_pat;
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
) struct { []const VMWordTrans, VMTrans } {
    const cnt: usize = code[p.*];
    p.* += 1;
    comptime var out: []const VMWordTrans = &.{};
    comptime var kwd_tr: VMTrans = .{};
    inline for (0..cnt) |_| {
        const w = strs[code[p.*]];
        p.* += 1;
        const tr = readTrans(code, p);
        if (w.len == 1 and w[0] == '*') {
            kwd_tr = tr;
        } else {
            out = out ++ &[_]VMWordTrans{.{ .word = w, .trans = tr }};
        }
    }
    return .{ out, kwd_tr };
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
            if ((r.hdr & hdr_prev_not) != 0) {
                r.prev_not = code[p];
                p += 1;
            }
            if ((r.hdr & hdr_boundary) != 0) {
                r.boundary_mask = final_masks[code[p]];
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
                    r.sub16 = @as(u16, code[p]) | (@as(u16, code[p + 1]) << 8);
                    r.cont_cc = code[p + 3];
                    const t_idx = code[p + 4];
                    if (t_idx != 0xff) r.table_idx = @intCast(t_idx);
                    p += 5;
                    if ((r.sub16 & wf_has_extra_start) != 0) p += 1;
                    if ((r.sub16 & wf_has_extra_cont) != 0) {
                        r.extra_cont = final_masks[code[p]];
                        p += 1;
                    }
                    if ((r.sub16 & wf_has_fallback) != 0) {
                        r.fallback_kind = @fromBackingInt(@intCast(code[p]));
                        p += 1;
                    }
                    if ((r.sub16 & wf_has_word_trans) != 0) {
                        const res = readWordTrans(code, &p, spec.strings);
                        r.word_trans = res[0];
                        r.kwd_trans = res[1];
                    }
                    if ((r.sub16 & wf_has_pre_pat) != 0) {
                        r.pre_guard = final_masks[code[p]];
                        r.pre_pat_off = @as(u16, code[p + 1]) | (@as(u16, code[p + 2]) << 8);
                        p += 3;
                    }
                    if ((r.sub16 & wf_has_after_pat) != 0) {
                        r.after_kind = @fromBackingInt(@intCast(code[p]));
                        r.after_guard = final_masks[code[p + 1]];
                        r.after_pat_off = @as(u16, code[p + 2]) | (@as(u16, code[p + 3]) << 8);
                        p += 4;
                    }
                    if ((r.sub16 & wf_has_kwd_call_pat) != 0) {
                        r.kwd_call_skip_table = @intCast(code[p]);
                        r.kwd_call_guard = final_masks[code[p + 1]];
                        r.kwd_call_pat_off = @as(u16, code[p + 2]) | (@as(u16, code[p + 3]) << 8);
                        p += 4;
                    }
                },
                op_number => {
                    r.sub8 = code[p];
                    p += 1;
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
                const has_extra = (r.sub16 & wf_has_extra_cont) != 0;
                for (0..256) |b| {
                    if ((byte_cc[b] & r.cont_cc) != 0 or (has_extra and hasBit(r.extra_cont, @intCast(b)))) {
                        cont[b] = 1;
                    }
                }
                var wt_first_mask: BitMask = fmt.empty_mask;
                var non_table_wt_mask: BitMask = fmt.empty_mask;
                var non_table_wt: []const VMWordTrans = &.{};
                for (r.word_trans) |wt| {
                    if (wt.word.len > 0) {
                        const b0 = wt.word[0];
                        wt_first_mask[b0 >> 6] |= @as(u64, 1) << @intCast(b0 & 63);
                        const in_table = r.table_idx >= 0 and
                            final_tables[@intCast(r.table_idx)].lookup(wt.word) != .plain;
                        if (!in_table) {
                            non_table_wt_mask[b0 >> 6] |= @as(u64, 1) << @intCast(b0 & 63);
                            non_table_wt = non_table_wt ++ &[_]VMWordTrans{wt};
                        }
                    }
                }
                const simple = (r.sub16 & (wf_has_pre_pat | wf_has_after_pat | wf_has_kwd_call_pat)) == 0 and
                    r.fallback_kind == .plain and
                    r.trans.op == tr_stay and
                    r.kwd_trans.op == tr_stay and
                    non_table_wt.len == 0;
                m.fast_ident = FastIdentInfo{
                    .cont = cont,
                    .table_idx = r.table_idx,
                    .simple = simple,
                    .bang_macro = (r.sub16 & wf_bang_macro) != 0,
                    .call_paren = (r.sub16 & wf_call_paren) != 0,
                    .has_pre_pat = (r.sub16 & wf_has_pre_pat) != 0,
                    .has_after_pat = (r.sub16 & wf_has_after_pat) != 0,
                    .has_kwd_call_pat = (r.sub16 & wf_has_kwd_call_pat) != 0,
                    .pre_guard = r.pre_guard,
                    .after_guard = r.after_guard,
                    .after_kind = r.after_kind,
                    .kwd_call_guard = r.kwd_call_guard,
                    .pre_pat_off = r.pre_pat_off,
                    .after_pat_off = r.after_pat_off,
                    .kwd_call_pat_off = r.kwd_call_pat_off,
                    .kwd_call_skip_table = r.kwd_call_skip_table,
                    .fallback_kind = r.fallback_kind,
                    .wt_first_mask = wt_first_mask,
                    .word_trans = r.word_trans,
                    .non_table_wt_mask = non_table_wt_mask,
                    .non_table_word_trans = non_table_wt,
                    .kwd_trans = r.kwd_trans,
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
                    const multiline = (r.sub8 & qf_multiline) != 0;
                    var stop: [256]u8 = @splat(0);
                    stop[r.quote_byte] = 1;
                    stop['\\'] = 1;
                    if (!multiline) stop['\n'] = 1;
                    m.fast_quoted[j] = FastQuotedInfo{
                        .stop = stop,
                        .quote_byte = r.quote_byte,
                        .emit = r.emit,
                        .multiline = multiline,
                        .raw = (r.sub8 & qf_raw) != 0,
                        .escapes = (r.sub8 & qf_escapes) != 0,
                        .colon_key = (r.sub8 & qf_colon_key) != 0,
                        .trans = r.trans,
                    };
                }
            }
            if ((mflags & mf_has_num_trans) != 0) {
                m.num_trans = readTrans(code, &p);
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
