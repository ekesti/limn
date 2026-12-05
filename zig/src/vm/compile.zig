const fmt = @import("format.zig");
const quoted = @import("quoted.zig");
const scan = @import("scan.zig");

const BitMask = fmt.BitMask;
const CompiledMode = fmt.CompiledMode;
const CompiledPool = fmt.CompiledPool;
const CompiledVM = fmt.CompiledVM;
const Emitter = fmt.Emitter;
const Grammar = fmt.Grammar;
const PoolSpec = fmt.PoolSpec;
const Span = fmt.Span;
const TokenKind = fmt.TokenKind;
const VMSpec = fmt.VMSpec;
const VMTrans = fmt.VMTrans;
const WordSlot = fmt.WordSlot;
const WordTable = fmt.WordTable;

fn readTrans(comptime code: []const u8, comptime p: *usize) VMTrans {
    comptime var op = code[p.*];
    p.* += 1;
    if (op == fmt.tr_stay or op == fmt.tr_pop_reconsume) {
        return .{ .op = op };
    }
    const mode = code[p.*];
    p.* += 1;
    comptime var ret_mode: u8 = 0xff;
    if (op == fmt.tr_push_ret) {
        ret_mode = code[p.*];
        p.* += 1;
        op = fmt.tr_push;
    }
    return .{ .op = op, .mode = mode, .ret_mode = ret_mode };
}

fn poolStr(comptime pool: *const CompiledPool, comptime idx: u8) []const u8 {
    return pool.str_blob[pool.str_offs[idx]..pool.str_offs[@as(usize, idx) + 1]];
}

pub fn compilePoolComptime(comptime spec: PoolSpec) CompiledPool {
    @setEvalBranchQuota(5_000_000);
    comptime {
        var total_str_bytes: usize = 0;
        for (spec.strings) |s| total_str_bytes += s.len;
        var str_blob: [total_str_bytes]u8 = undefined;
        var str_offs: [spec.strings.len + 1]u16 = undefined;
        var off: usize = 0;
        for (spec.strings, 0..) |s, i| {
            str_offs[i] = @intCast(off);
            @memcpy(str_blob[off .. off + s.len], s);
            off += s.len;
        }
        str_offs[spec.strings.len] = @intCast(off);
        const final_str_blob = str_blob;
        const final_str_offs = str_offs;

        var masks: [spec.masks.len]BitMask = undefined;
        for (spec.masks, 0..) |ms, i| {
            masks[i] = fmt.makeBitMask(ms);
        }
        const final_masks = masks;
        return .{
            .str_blob = if (total_str_bytes > 0) &final_str_blob else "",
            .str_offs = if (spec.strings.len > 0) &final_str_offs else &.{},
            .masks = if (spec.masks.len > 0) &final_masks else &.{},
            .pat_code = spec.pat_code,
            .rule_code = spec.rule_code,
        };
    }
}

fn resolveTableGroups(comptime specs: []const fmt.WordTableSpec, comptime idx: usize) []const fmt.WordGroup {
    const ts = specs[idx];
    if (ts.base == 0) return ts.groups;
    return resolveTableGroups(specs, @as(usize, ts.base - 1)) ++ ts.groups;
}

fn storeRule(comptime T: type, comptime ref: *fmt.RuleRef, comptime buf: []T, comptime n: *usize, comptime op: u8, comptime same_op: bool, comptime val: T) void {
    if (same_op) {
        buf[ref.sub] = val;
    } else {
        ref.* = .{ .op = op, .sub = @intCast(n.*) };
        buf[n.*] = val;
        n.* += 1;
    }
}

fn compileVMComptime(comptime spec: VMSpec) CompiledVM {
    @setEvalBranchQuota(20_000_000);
    comptime {
        const pool = spec.pool;
        var tables: [spec.tables.len]WordTable = undefined;
        var wt_blob: []const u8 = "";
        var wt_slots: []const WordSlot = &.{};
        for (spec.tables, 0..) |ts, i| {
            const groups = resolveTableGroups(spec.tables, i);
            const built = WordTable.buildComptime(ts.fold_case, groups, wt_blob.len, wt_slots.len);
            tables[i] = built.table;
            if (built.blob.len > 0) wt_blob = wt_blob ++ built.blob;
            if (built.slots.len > 0) wt_slots = wt_slots ++ built.slots;
        }
        const final_tables = tables;

        const p_code = spec.parent_code;
        const code = spec.code;
        const has_parent = p_code.len > 0;
        var pp: usize = 0;
        var p: usize = 0;
        const parent_num_rules: usize = if (has_parent) p_code[0] else 0;
        const parent_num_modes: usize = if (has_parent) p_code[1] else 0;
        if (has_parent) pp = 2;
        const num_rules: usize = code[p];
        const num_modes: usize = code[p + 1];
        p += 2;
        const n_rule_patches: usize = if (has_parent) blk: {
            const n = code[p];
            p += 1;
            break :blk n;
        } else 0;
        const total_rule_steps: usize = if (has_parent) parent_num_rules + n_rule_patches else num_rules;
        const buf_cap: usize = num_rules + n_rule_patches;

        var rule_refs: [num_rules]fmt.RuleRef = undefined;
        var lits_buf: [buf_cap]fmt.LitRule = undefined;
        var words_buf: [buf_cap]fmt.WordRule = undefined;
        var nums_buf: [buf_cap]fmt.NumRule = undefined;
        var quoted_buf: [buf_cap]fmt.QuotedRule = undefined;
        var comments_buf: [buf_cap]fmt.CommentRule = undefined;
        var pats_buf: [buf_cap]fmt.PatRule = undefined;
        var n_lits: usize = 0;
        var n_words: usize = 0;
        var n_nums: usize = 0;
        var n_quoted: usize = 0;
        var n_comments: usize = 0;
        var n_pats: usize = 0;

        var str_idx_pool: []const u8 = &.{};
        var word_trans_pool: []const fmt.VMWordTrans = &.{};

        for (0..total_rule_steps) |step| {
            const use_parent = has_parent and step < parent_num_rules;
            const r_code = if (use_parent) p_code else code;
            const rp = if (use_parent) &pp else &p;
            const i: usize = if (has_parent and !use_parent) blk: {
                const idx: usize = code[p];
                p += 1;
                break :blk idx;
            } else step;
            const overwrite = has_parent and !use_parent and i < parent_num_rules;

            var op = r_code[rp.*];
            rp.* += 1;
            var src_code: []const u8 = r_code;
            var sp: usize = rp.*;
            var trans: VMTrans = .{};
            var has_trans_override = false;
            if (op == fmt.op_shared_ref or op == fmt.op_shared_ref_trans) {
                sp = @as(usize, r_code[rp.*]) | (@as(usize, r_code[rp.* + 1]) << 8);
                rp.* += 2;
                if (op == fmt.op_shared_ref_trans) {
                    trans = readTrans(r_code, rp);
                }
                has_trans_override = true;
                src_code = pool.rule_code;
                op = src_code[sp];
                sp += 1;
            }
            const hdr = src_code[sp];
            sp += 1;
            var prev_mask: u8 = fmt.no_mask;
            if ((hdr & fmt.hdr_prev_mask) != 0) {
                prev_mask = src_code[sp];
                sp += 1;
            }
            if (!has_trans_override and (hdr & fmt.hdr_trans) != 0) {
                trans = readTrans(src_code, &sp);
            }

            const same_op = overwrite and rule_refs[i].op == op;
            switch (op) {
                fmt.op_lit => {
                    const emit: TokenKind = @fromBackingInt(@intCast(src_code[sp]));
                    const flags = src_code[sp + 1];
                    const cnt: usize = src_code[sp + 2];
                    sp += 3;
                    const lits_off: u16 = @intCast(str_idx_pool.len);
                    str_idx_pool = str_idx_pool ++ src_code[sp .. sp + cnt];
                    sp += cnt;
                    var next_mask: u8 = fmt.no_mask;
                    if ((flags & fmt.lf_has_next_mask) != 0) {
                        next_mask = src_code[sp];
                        sp += 1;
                    }
                    storeRule(fmt.LitRule, &rule_refs[i], &lits_buf, &n_lits, fmt.op_lit, same_op, .{
                        .hdr = hdr,
                        .prev_mask = prev_mask,
                        .emit = emit,
                        .flags = flags,
                        .next_mask = next_mask,
                        .trans = trans,
                        .lits = .{ .off = lits_off, .len = @intCast(cnt) },
                    });
                },
                fmt.op_word => {
                    var r: fmt.WordRule = .{
                        .hdr = hdr,
                        .prev_mask = prev_mask,
                        .flags = src_code[sp],
                        .cont_mask = src_code[sp + 1],
                        .trans = trans,
                    };
                    const t_idx = src_code[sp + 2];
                    if (t_idx != fmt.no_table) {
                        r.table_idx = t_idx;
                        if (t_idx < spec.tables.len) {
                            r.word_trans_fold = spec.tables[t_idx].fold_case;
                        }
                    }
                    sp += 3;
                    if ((r.flags & fmt.wf_has_fallback) != 0) {
                        r.fallback_kind = @fromBackingInt(@intCast(src_code[sp]));
                        sp += 1;
                    }
                    if ((r.flags & fmt.wf_has_word_trans) != 0) {
                        const wt_cnt: usize = src_code[sp];
                        sp += 1;
                        const wt_off: u16 = @intCast(word_trans_pool.len);
                        var wt_chunk: [wt_cnt]fmt.VMWordTrans = undefined;
                        for (0..wt_cnt) |j| {
                            const w_idx = src_code[sp];
                            sp += 1;
                            const tr = readTrans(src_code, &sp);
                            wt_chunk[j] = .{ .word_idx = w_idx, .trans = tr };
                            const w = poolStr(pool, w_idx);
                            if (w.len > 0) {
                                const tag = fmt.wtTag(w[0], w[w.len - 1], w.len, r.word_trans_fold);
                                r.wt_first_mask[tag >> 6] |= @as(u64, 1) << @intCast(tag & 63);
                            }
                        }
                        const frozen_wt = wt_chunk;
                        word_trans_pool = word_trans_pool ++ &frozen_wt;
                        r.word_trans = .{ .off = wt_off, .len = @intCast(wt_cnt) };
                    }
                    if ((r.flags & fmt.wf_has_kind_trans) != 0) {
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
                        r.checks[j] = fmt.VMWordCheck{
                            .when = chk_hdr & 3,
                            .kind = @fromBackingInt(@intCast(kind_id)),
                            .consume = (chk_hdr & 4) != 0,
                            .no_space = (chk_hdr & 8) != 0,
                            .skip_table = skip_t,
                            .guard_mask = guard_idx,
                            .pat_off = pat_off,
                        };
                    }
                    storeRule(fmt.WordRule, &rule_refs[i], &words_buf, &n_words, fmt.op_word, same_op, r);
                },
                fmt.op_number => {
                    var r: fmt.NumRule = .{
                        .hdr = hdr,
                        .prev_mask = prev_mask,
                        .flags = src_code[sp],
                        .trans = trans,
                    };
                    sp += 1;
                    if ((r.flags & fmt.nf_has_suffix) != 0) {
                        r.suffix_mask = src_code[sp];
                        r.suffix_pat = @as(u16, src_code[sp + 1]) | (@as(u16, src_code[sp + 2]) << 8);
                        sp += 3;
                    }
                    storeRule(fmt.NumRule, &rule_refs[i], &nums_buf, &n_nums, fmt.op_number, same_op, r);
                },
                fmt.op_quoted => {
                    const q_byte = src_code[sp];
                    const emit: TokenKind = @fromBackingInt(@intCast(src_code[sp + 1]));
                    const flags = src_code[sp + 2];
                    sp += 3;
                    var prefix_idx: u8 = fmt.no_mask;
                    if ((flags & fmt.qf_has_prefix) != 0) {
                        prefix_idx = src_code[sp];
                        sp += 1;
                    }
                    var esc_flags: u8 = 0;
                    if ((flags & fmt.qf_has_esc_flags) != 0) {
                        esc_flags = src_code[sp];
                        sp += 1;
                    }
                    storeRule(fmt.QuotedRule, &rule_refs[i], &quoted_buf, &n_quoted, fmt.op_quoted, same_op, .{
                        .hdr = hdr,
                        .prev_mask = prev_mask,
                        .quote_byte = q_byte,
                        .emit = emit,
                        .flags = flags,
                        .esc_flags = esc_flags,
                        .stop_mask = quoted.quoteStopMask(q_byte, (flags & fmt.qf_multiline) != 0),
                        .trans = trans,
                        .prefix_idx = prefix_idx,
                    });
                },
                fmt.op_comment => {
                    var r: fmt.CommentRule = .{
                        .hdr = hdr,
                        .prev_mask = prev_mask,
                        .flags = src_code[sp],
                        .trans = trans,
                    };
                    sp += 1;
                    if ((r.flags & fmt.cf_block) != 0) {
                        r.open_idx = src_code[sp];
                        r.close_idx = src_code[sp + 1];
                        sp += 2;
                    } else {
                        const cnt: usize = src_code[sp];
                        sp += 1;
                        const lits_off: u16 = @intCast(str_idx_pool.len);
                        str_idx_pool = str_idx_pool ++ src_code[sp .. sp + cnt];
                        sp += cnt;
                        r.lits = .{ .off = lits_off, .len = @intCast(cnt) };
                    }
                    storeRule(fmt.CommentRule, &rule_refs[i], &comments_buf, &n_comments, fmt.op_comment, same_op, r);
                },
                fmt.op_pat => {
                    const pat_off = @as(u16, src_code[sp]) | (@as(u16, src_code[sp + 1]) << 8);
                    sp += 2;
                    storeRule(fmt.PatRule, &rule_refs[i], &pats_buf, &n_pats, fmt.op_pat, same_op, .{
                        .hdr = hdr,
                        .prev_mask = prev_mask,
                        .trans = trans,
                        .pat_off = pat_off,
                    });
                },
                else => {},
            }
            if (!has_trans_override) {
                rp.* = sp;
            }
        }
        const final_rule_refs = rule_refs;
        const final_lits: [n_lits]fmt.LitRule = lits_buf[0..n_lits].*;
        const final_words: [n_words]fmt.WordRule = words_buf[0..n_words].*;
        const final_nums: [n_nums]fmt.NumRule = nums_buf[0..n_nums].*;
        const final_quoted: [n_quoted]fmt.QuotedRule = quoted_buf[0..n_quoted].*;
        const final_comments: [n_comments]fmt.CommentRule = comments_buf[0..n_comments].*;
        const final_pats: [n_pats]fmt.PatRule = pats_buf[0..n_pats].*;

        const n_mode_patches: usize = if (has_parent) blk: {
            const n = code[p];
            p += 1;
            break :blk n;
        } else 0;
        const total_mode_steps: usize = if (has_parent) parent_num_modes + n_mode_patches else num_modes;

        var fast_single_pool: []const fmt.FastSingleLit = &.{};
        var lit_guard_pool: []const fmt.FastLitGuard = &.{};
        var chain_spans: []const Span = &.{};
        var chain_data: []const u8 = &.{};
        var guard_chain_pool: []const u8 = &.{};

        var sl_lens: [num_modes]usize = @splat(0);
        var ch_lens: [num_modes]usize = @splat(0);
        var modes: [num_modes]CompiledMode = undefined;
        for (0..total_mode_steps) |step| {
            const use_parent = has_parent and step < parent_num_modes;
            const m_code = if (use_parent) p_code else code;
            const mp = if (use_parent) &pp else &p;
            const mi: usize = if (has_parent and !use_parent) blk: {
                const idx: usize = code[p];
                p += 1;
                break :blk idx;
            } else step;

            var m: CompiledMode = .{};
            const mflags = m_code[mp.*];
            mp.* += 1;
            if ((mflags & fmt.mf_has_default_kind) != 0) {
                m.default_kind = @fromBackingInt(@intCast(m_code[mp.*]));
                mp.* += 1;
            }
            if ((mflags & fmt.mf_has_newline_trans) != 0) {
                m.newline_tr = readTrans(m_code, mp);
            }
            if ((mflags & fmt.mf_has_default_trans) != 0) {
                m.default_tr = readTrans(m_code, mp);
            }
            if ((mflags & fmt.mf_has_fast_ident) != 0) {
                m.fast_ident_idx = final_rule_refs[m_code[mp.*]].sub;
                mp.* += 1;
            }
            if ((mflags & (fmt.mf_has_ident_guard | fmt.mf_has_lit_guard)) != 0) {
                var inherited_gc = false;
                var gc: [256]u8 = @splat(0);
                if ((mflags & fmt.mf_has_ident_guard) != 0) {
                    m.ident_guard_mask = m_code[mp.*];
                    const cnt = m_code[mp.* + 1];
                    mp.* += 2;
                    if ((cnt & 0x80) != 0) {
                        m.guard_chain_off = modes[cnt & 0x7f].guard_chain_off;
                        inherited_gc = true;
                    } else {
                        for (0..cnt) |_| {
                            gc[m_code[mp.*]] = m_code[mp.* + 1];
                            mp.* += 2;
                        }
                    }
                }
                if ((mflags & fmt.mf_has_lit_guard) != 0) {
                    const cnt = m_code[mp.*];
                    mp.* += 1;
                    if ((cnt & 0x80) != 0) {
                        const base = modes[cnt & 0x7f];
                        m.guard_chain_off = base.guard_chain_off;
                        m.lit_guards_off = base.lit_guards_off;
                        inherited_gc = true;
                    } else {
                        m.lit_guards_off = @intCast(lit_guard_pool.len);
                        var lgs: [cnt]fmt.FastLitGuard = undefined;
                        for (0..cnt) |j| {
                            const b = m_code[mp.*];
                            const mask_idx = m_code[mp.* + 1];
                            const chain_idx = m_code[mp.* + 2];
                            const emit: TokenKind = @fromBackingInt(@intCast(m_code[mp.* + 3]));
                            mp.* += 4;
                            gc[b] = @intCast(j);
                            lgs[j] = .{
                                .mask_idx = mask_idx,
                                .chain_idx = chain_idx,
                                .emit = emit,
                                .trans = readTrans(m_code, mp),
                            };
                        }
                        const final_lgs = lgs;
                        lit_guard_pool = lit_guard_pool ++ &final_lgs;
                    }
                }
                if (!inherited_gc) {
                    const final_gc = gc;
                    m.guard_chain_off = @intCast(guard_chain_pool.len);
                    guard_chain_pool = guard_chain_pool ++ &final_gc;
                }
            }
            if ((mflags & fmt.mf_has_fast_quoted) != 0) {
                const cnt: usize = m_code[mp.*];
                mp.* += 1;
                for (0..cnt) |j| {
                    m.fast_quoted_idx[j] = final_rule_refs[m_code[mp.*]].sub;
                    mp.* += 1;
                }
            }
            if ((mflags & fmt.mf_has_fast_num) != 0) {
                const nflags = m_code[mp.*];
                mp.* += 1;
                if ((nflags & 1) != 0) {
                    m.num_trans = readTrans(m_code, mp);
                }
                if ((nflags & 2) != 0) {
                    m.num_suffix_mask = m_code[mp.*];
                    m.num_suffix_pat = @as(u16, m_code[mp.* + 1]) | (@as(u16, m_code[mp.* + 2]) << 8);
                    mp.* += 3;
                }
            }

            const sl_byte = m_code[mp.*];
            mp.* += 1;
            if ((sl_byte & 0xc0) == 0xc0) {
                const base_idx: usize = sl_byte & 0x3f;
                const new_len: usize = m_code[mp.*];
                const n_patches: usize = m_code[mp.* + 1];
                mp.* += 2;
                const base_off: usize = modes[base_idx].fast_single_off;
                const copy_len = @min(sl_lens[base_idx], new_len);
                m.fast_single_off = @intCast(fast_single_pool.len);
                var sls: [new_len]fmt.FastSingleLit = undefined;
                for (0..copy_len) |j| sls[j] = fast_single_pool[base_off + j];
                for (copy_len..new_len) |j| sls[j] = .{ .emit = .plain, .trans = .{} };
                for (0..n_patches) |_| {
                    const idx: usize = m_code[mp.*];
                    const emit: TokenKind = @fromBackingInt(@intCast(m_code[mp.* + 1]));
                    mp.* += 2;
                    sls[idx] = .{ .emit = emit, .trans = readTrans(m_code, mp) };
                }
                const final_sls = sls;
                fast_single_pool = fast_single_pool ++ &final_sls;
                sl_lens[mi] = new_len;
            } else if ((sl_byte & 0x80) != 0) {
                const base_idx: usize = sl_byte & 0x3f;
                m.fast_single_off = modes[base_idx].fast_single_off;
                sl_lens[mi] = sl_lens[base_idx];
            } else if (sl_byte > 0) {
                const sl_cnt: usize = sl_byte;
                m.fast_single_off = @intCast(fast_single_pool.len);
                var sls: [sl_cnt]fmt.FastSingleLit = undefined;
                for (0..sl_cnt) |j| {
                    const emit: TokenKind = @fromBackingInt(@intCast(m_code[mp.*]));
                    mp.* += 1;
                    sls[j] = .{
                        .emit = emit,
                        .trans = readTrans(m_code, mp),
                    };
                }
                const final_sls = sls;
                fast_single_pool = fast_single_pool ++ &final_sls;
                sl_lens[mi] = sl_cnt;
            } else {
                sl_lens[mi] = 0;
            }

            const ch_byte = m_code[mp.*];
            mp.* += 1;
            if ((ch_byte & 0xc0) == 0xc0) {
                const base_idx: usize = ch_byte & 0x3f;
                const new_len: usize = m_code[mp.*];
                const n_patches: usize = m_code[mp.* + 1];
                mp.* += 2;
                const base_off: usize = modes[base_idx].chains_off;
                const copy_len = @min(ch_lens[base_idx], new_len);
                m.chains_off = @intCast(chain_spans.len);
                var spans: [new_len]Span = undefined;
                for (0..copy_len) |j| spans[j] = chain_spans[base_off + j];
                for (copy_len..new_len) |j| spans[j] = .{ .off = 0, .len = 0 };
                for (0..n_patches) |_| {
                    const idx: usize = m_code[mp.*];
                    const clen: usize = m_code[mp.* + 1];
                    mp.* += 2;
                    const d_off: u16 = @intCast(chain_data.len);
                    chain_data = chain_data ++ m_code[mp.* .. mp.* + clen];
                    mp.* += clen;
                    spans[idx] = .{ .off = d_off, .len = @intCast(clen) };
                }
                const final_spans = spans;
                chain_spans = chain_spans ++ &final_spans;
                ch_lens[mi] = new_len;
            } else if ((ch_byte & 0x80) != 0) {
                const base_idx: usize = ch_byte & 0x3f;
                m.chains_off = modes[base_idx].chains_off;
                ch_lens[mi] = ch_lens[base_idx];
            } else if (ch_byte > 0) {
                const chain_cnt: usize = ch_byte;
                m.chains_off = @intCast(chain_spans.len);
                var spans: [chain_cnt]Span = undefined;
                for (0..chain_cnt) |j| {
                    const clen: usize = m_code[mp.*];
                    mp.* += 1;
                    const d_off: u16 = @intCast(chain_data.len);
                    chain_data = chain_data ++ m_code[mp.* .. mp.* + clen];
                    mp.* += clen;
                    spans[j] = .{ .off = d_off, .len = @intCast(clen) };
                }
                const final_spans = spans;
                chain_spans = chain_spans ++ &final_spans;
                ch_lens[mi] = chain_cnt;
            } else {
                ch_lens[mi] = 0;
            }

            if (m_code[mp.*] == 0) {
                const base_idx: usize = m_code[mp.* + 1];
                const n_patches: usize = m_code[mp.* + 2];
                mp.* += 3;
                m.action = modes[base_idx].action;
                for (0..n_patches) |_| {
                    m.action[m_code[mp.*]] = m_code[mp.* + 1];
                    mp.* += 2;
                }
            } else {
                var b: usize = 0;
                while (b < 256) {
                    const cnt: usize = m_code[mp.*];
                    const val = m_code[mp.* + 1];
                    mp.* += 2;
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
            .tables = if (spec.tables.len > 0) &final_tables else &.{},
            .wt_blob = wt_blob,
            .wt_slots = wt_slots,
            .str_blob = pool.str_blob,
            .str_offs = pool.str_offs,
            .masks = pool.masks,
            .pat_code = pool.pat_code,
            .rule_refs = if (num_rules > 0) &final_rule_refs else &.{},
            .lits = if (n_lits > 0) &final_lits else &.{},
            .words = if (n_words > 0) &final_words else &.{},
            .nums = if (n_nums > 0) &final_nums else &.{},
            .quoted = if (n_quoted > 0) &final_quoted else &.{},
            .comments = if (n_comments > 0) &final_comments else &.{},
            .pats = if (n_pats > 0) &final_pats else &.{},
            .str_idx_pool = str_idx_pool,
            .word_trans_pool = word_trans_pool,
            .fast_single_pool = fast_single_pool,
            .lit_guard_pool = lit_guard_pool,
            .chain_spans = chain_spans,
            .chain_data = chain_data,
            .guard_chain_pool = guard_chain_pool,
            .modes = if (num_modes > 0) &final_modes else &.{},
            .embeds = spec.embeds,
            .start_mode = spec.start_mode,
        };
    }
}

pub fn makeVMGrammar(comptime spec: VMSpec) Grammar {
    const compiled = comptime compileVMComptime(spec);
    return Grammar.init(spec.name, struct {
        fn scanFn(src: []const u8, e: *Emitter) void {
            scan.scanVM(src, &compiled, e);
        }
    }.scanFn, spec.aliases);
}
