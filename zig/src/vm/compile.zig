const std = @import("std");
const fmt = @import("format.zig");
const scan = @import("scan.zig");

const BitMask = fmt.BitMask;
const CompiledMode = fmt.CompiledMode;
const CompiledPool = fmt.CompiledPool;
const CompiledVM = fmt.CompiledVM;
const Grammar = fmt.Grammar;
const PoolSpec = fmt.PoolSpec;
const Span = fmt.Span;
const TokenKind = fmt.TokenKind;
const VMSpec = fmt.VMSpec;
const VMTrans = fmt.VMTrans;
const WordSlot = fmt.WordSlot;
const WordTable = fmt.WordTable;

const cond_hdr_mask = fmt.hdr_at_line_start | fmt.hdr_prev_mask;
const non_plain_lit_flags = fmt.lf_case_insensitive | fmt.lf_require_space_after | fmt.lf_has_next_mask;

fn Buf(comptime T: type, comptime cap: usize) type {
    return struct {
        data: [cap]T = undefined,
        len: usize = 0,

        fn push(self: *@This(), v: T) usize {
            const idx = self.len;
            self.data[idx] = v;
            self.len += 1;
            return idx;
        }

        fn extend(self: *@This(), src: []const T) Span {
            const off: u16 = @intCast(self.len);
            @memcpy(self.data[self.len .. self.len + src.len], src);
            self.len += src.len;
            return .{ .off = off, .len = @intCast(src.len) };
        }

        fn slice(self: *const @This()) []const T {
            return self.data[0..self.len];
        }

        fn freeze(comptime self: *const @This()) []const T {
            if (self.len == 0) return &.{};
            const arr: [self.len]T = self.data[0..self.len].*;
            return &arr;
        }
    };
}

const Reader = struct {
    code: []const u8,
    p: usize = 0,

    fn byte(comptime self: *Reader) u8 {
        const v = self.code[self.p];
        self.p += 1;
        return v;
    }

    fn u16le(comptime self: *Reader) u16 {
        const v = @as(u16, self.code[self.p]) | (@as(u16, self.code[self.p + 1]) << 8);
        self.p += 2;
        return v;
    }

    fn take(comptime self: *Reader, comptime n: usize) []const u8 {
        const s = self.code[self.p .. self.p + n];
        self.p += n;
        return s;
    }

    fn trans(comptime self: *Reader) VMTrans {
        comptime var op = self.byte();
        if (op == fmt.tr_stay or op == fmt.tr_pop_reconsume) return .{ .op = op };
        const mode = self.byte();
        comptime var ret_mode: u8 = 0xff;
        if (op == fmt.tr_push_ret) {
            ret_mode = self.byte();
            op = fmt.tr_push;
        }
        return .{ .op = op, .mode = mode, .ret_mode = ret_mode };
    }
};

fn poolStr(comptime pool: *const CompiledPool, comptime idx: u8) []const u8 {
    return pool.str_blob[pool.str_offs[idx]..pool.str_offs[@as(usize, idx) + 1]];
}

fn sameByte(a: u8, b: u8, fold: bool) bool {
    return a == b or (fold and std.ascii.toLower(a) == std.ascii.toLower(b));
}

fn setFoldBit(m: *BitMask, b: u8, fold: bool) void {
    fmt.setBit(m, b);
    if (fold) {
        if (b >= 'a' and b <= 'z') fmt.setBit(m, b - 32);
        if (b >= 'A' and b <= 'Z') fmt.setBit(m, b + 32);
    }
}

fn internMask(comptime b: *Buf(BitMask, 512), comptime m: BitMask) u16 {
    for (b.slice(), 0..) |x, i| if (std.mem.eql(u64, &x, &m)) return @intCast(i);
    const idx: u16 = @intCast(b.len);
    b.data[b.len] = m;
    b.len += 1;
    return idx;
}

fn findSlot(comptime T: type, comptime s: []const T, comptime item: T) ?usize {
    for (s, 0..) |x, i| if (x.eql(item)) return i;
    return null;
}

fn findChain(comptime spans: []const Span, comptime data: []const u8, comptime cs: []const u8) ?usize {
    for (spans, 0..) |sp, ci| {
        if (sp.len == cs.len and std.mem.eql(u8, data[sp.off .. sp.off + sp.len], cs)) return ci;
    }
    return null;
}

pub fn compilePoolComptime(comptime spec: PoolSpec) CompiledPool {
    @setEvalBranchQuota(1_000_000);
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
        const f_blob = str_blob;
        const f_offs = str_offs;

        var masks: [spec.masks.len]BitMask = undefined;
        for (spec.masks, 0..) |ms, i| masks[i] = fmt.makeBitMask(ms);
        const f_masks = masks;
        return .{
            .str_blob = if (total_str_bytes > 0) &f_blob else "",
            .str_offs = if (spec.strings.len > 0) &f_offs else &.{},
            .masks = if (spec.masks.len > 0) &f_masks else &.{},
            .pat_code = spec.pat_code,
        };
    }
}

fn resolveTableGroups(comptime specs: []const fmt.WordTableSpec, comptime idx: usize) []const fmt.WordGroup {
    const ts = specs[idx];
    return if (ts.base == 0) ts.groups else resolveTableGroups(specs, @as(usize, ts.base - 1)) ++ ts.groups;
}

const Decoded = struct {
    pool: *const CompiledPool,
    refs: []const fmt.RuleRef,
    hdrs: []const u8,
    lits: []const fmt.LitRule,
    words: []const fmt.WordRule,
    nums: []const fmt.NumRule,
    quoted: []const fmt.QuotedRule,
    comments: []const fmt.CommentRule,
    str_idx: []const u8,

    fn isFastIdent(d: Decoded, r_idx: u8) bool {
        const ref = d.refs[r_idx];
        return ref.op == fmt.op_word and (d.hdrs[r_idx] & cond_hdr_mask) == 0 and
            (d.words[ref.sub].flags & fmt.wf_require_table_hit) == 0;
    }

    fn plainSingleLit(d: Decoded, r_idx: u8, b: u8) ?fmt.FastSingleLit {
        if (b == '\n' or b >= 128 or d.refs[r_idx].op != fmt.op_lit) return null;
        const r = d.lits[d.refs[r_idx].sub];
        if ((r.hdr & cond_hdr_mask) != 0 or (r.flags & non_plain_lit_flags) != 0) return null;
        if ((r.flags & fmt.lf_inline_bytes) == 0) {
            for (d.str_idx[r.lits.off .. @as(usize, r.lits.off) + r.lits.len]) |s_idx| {
                const s = poolStr(d.pool, s_idx);
                if (s.len > 1 and s[0] == b) return null;
            }
        }
        return .{ .emit = r.emit, .trans = r.trans };
    }

    fn isUncondSingleByte(d: Decoded, r_idx: u8, b: u8) bool {
        if (d.refs[r_idx].op != fmt.op_lit) return false;
        const r = d.lits[d.refs[r_idx].sub];
        if ((r.hdr & cond_hdr_mask) != 0 or (r.flags & (fmt.lf_require_space_after | fmt.lf_has_next_mask)) != 0) return false;
        const fold = (r.flags & fmt.lf_case_insensitive) != 0;
        const entries = d.str_idx[r.lits.off .. @as(usize, r.lits.off) + r.lits.len];
        for (entries) |entry| {
            if ((r.flags & fmt.lf_inline_bytes) != 0) {
                if (sameByte(entry, b, fold)) return true;
            } else {
                const s = poolStr(d.pool, entry);
                if (s.len == 1 and sameByte(s[0], b, fold)) return true;
            }
        }
        return false;
    }

    fn ruleSecondBytes(d: Decoded, r_idx: u8, b: u8) ?BitMask {
        if ((d.hdrs[r_idx] & cond_hdr_mask) != 0 or b >= 128) return null;
        const ref = d.refs[r_idx];
        var out: BitMask = fmt.empty_mask;
        switch (ref.op) {
            fmt.op_lit => {
                const r = d.lits[ref.sub];
                if ((r.flags & fmt.lf_require_space_after) != 0) return null;
                if ((r.flags & fmt.lf_inline_bytes) != 0) {
                    return if (r.next_mask != fmt.no_mask) d.pool.masks[r.next_mask] else null;
                }
                const fold = (r.flags & fmt.lf_case_insensitive) != 0;
                for (d.str_idx[r.lits.off .. @as(usize, r.lits.off) + r.lits.len]) |s_idx| {
                    const s = poolStr(d.pool, s_idx);
                    if (s.len == 0 or !sameByte(s[0], b, fold)) continue;
                    if (s.len >= 2) {
                        setFoldBit(&out, s[1], fold);
                    } else if (r.next_mask != fmt.no_mask) {
                        fmt.orMask(&out, d.pool.masks[r.next_mask]);
                    } else return null;
                }
            },
            fmt.op_number => if ((d.nums[ref.sub].flags & fmt.nf_dot_leading) != 0 and b == '.') {
                for ('0'..'9' + 1) |ch| fmt.setBit(&out, @intCast(ch));
            },
            fmt.op_quoted => {
                const r = d.quoted[ref.sub];
                if ((r.flags & fmt.qf_has_prefix) != 0) {
                    const prefix = poolStr(d.pool, r.prefix_idx);
                    const fold = (r.flags & fmt.qf_prefix_fold) != 0;
                    if (prefix.len == 0 or !sameByte(prefix[0], b, fold)) return null;
                    if (prefix.len >= 2) setFoldBit(&out, prefix[1], fold) else fmt.setBit(&out, r.quote_byte);
                } else if ((r.flags & fmt.qf_triple) != 0 and b == r.quote_byte) {
                    fmt.setBit(&out, r.quote_byte);
                }
            },
            fmt.op_comment => {
                const r = d.comments[ref.sub];
                if ((r.flags & fmt.cf_block) != 0) {
                    const open = poolStr(d.pool, r.open_idx);
                    if (open.len >= 2 and open[0] == b) fmt.setBit(&out, open[1]);
                } else {
                    for (d.str_idx[r.lits.off .. @as(usize, r.lits.off) + r.lits.len]) |s_idx| {
                        const s = poolStr(d.pool, s_idx);
                        if (s.len == 0 or s[0] != b) continue;
                        if (s.len < 2) return null;
                        fmt.setBit(&out, s[1]);
                    }
                }
            },
            else => return null,
        }
        return if (fmt.maskIsEmpty(out)) null else out;
    }
};

fn compileVMCore(
    comptime pool: *const CompiledPool,
    comptime table_specs: []const fmt.WordTableSpec,
    comptime embeds: []const *const fn () *const Grammar,
    comptime code: []const u8,
) CompiledVM {
    @setEvalBranchQuota(2_000_000);
    comptime {
        var tables: [table_specs.len]WordTable = undefined;
        var wt_blob: []const u8 = "";
        var wt_slots: []const WordSlot = &.{};
        for (table_specs, 0..) |ts, i| {
            const built = WordTable.buildComptime(ts.fold_case, resolveTableGroups(table_specs, i), wt_blob.len, wt_slots.len);
            tables[i] = built.table;
            if (built.blob.len > 0) wt_blob = wt_blob ++ built.blob;
            if (built.slots.len > 0) wt_slots = wt_slots ++ built.slots;
        }
        const f_tables = tables;

        var rd: Reader = .{ .code = code };
        const num_rules: usize = rd.byte();
        const num_modes: usize = rd.byte();

        var rule_refs: [num_rules]fmt.RuleRef = undefined;
        var rule_hdrs: [num_rules]u8 = undefined;
        var rule_first_masks: [num_rules]BitMask = @splat(fmt.empty_mask);
        var lits: Buf(fmt.LitRule, num_rules) = .{};
        var words: Buf(fmt.WordRule, num_rules) = .{};
        var nums: Buf(fmt.NumRule, num_rules) = .{};
        var quoted: Buf(fmt.QuotedRule, num_rules) = .{};
        var comments: Buf(fmt.CommentRule, num_rules) = .{};
        var pats: Buf(fmt.PatRule, num_rules) = .{};

        var str_idx: Buf(u8, 2048) = .{};
        var word_trans: Buf(fmt.VMWordTrans, 512) = .{};
        var word_checks: Buf(fmt.VMWordCheck, 256) = .{};
        var guard_masks: Buf(BitMask, 512) = .{};

        for (0..num_rules) |i| {
            const op = rd.byte();
            const hdr = rd.byte();
            rule_hdrs[i] = hdr;
            const prev_mask = if ((hdr & fmt.hdr_prev_mask) != 0) rd.byte() else fmt.no_mask;
            const trans = if ((hdr & fmt.hdr_trans) != 0) rd.trans() else VMTrans{};
            var fm: BitMask = fmt.empty_mask;

            switch (op) {
                fmt.op_lit => {
                    const emit: TokenKind = @fromBackingInt(@intCast(rd.byte()));
                    const flags = rd.byte();
                    const entries = rd.take(rd.byte());
                    const span = str_idx.extend(entries);
                    const next_mask = if ((flags & fmt.lf_has_next_mask) != 0) rd.byte() else fmt.no_mask;
                    const fold = (flags & fmt.lf_case_insensitive) != 0;
                    for (entries) |entry| {
                        if ((flags & fmt.lf_inline_bytes) != 0) {
                            setFoldBit(&fm, entry, fold);
                        } else {
                            const s = poolStr(pool, entry);
                            if (s.len > 0) setFoldBit(&fm, s[0], fold);
                        }
                    }
                    rule_refs[i] = .{ .op = op, .sub = @intCast(lits.push(.{
                        .hdr = hdr,
                        .prev_mask = prev_mask,
                        .emit = emit,
                        .flags = flags,
                        .next_mask = next_mask,
                        .trans = trans,
                        .lits = span,
                    })) };
                },
                fmt.op_word => {
                    const flags = rd.byte();
                    fm = pool.masks[rd.byte()];
                    const cont_mask = rd.byte();
                    const t_idx = rd.byte();
                    var r: fmt.WordRule = .{
                        .hdr = hdr,
                        .prev_mask = prev_mask,
                        .flags = flags,
                        .cont_mask = cont_mask,
                        .table_idx = t_idx,
                        .word_trans_fold = t_idx != fmt.no_table and t_idx < table_specs.len and table_specs[t_idx].fold_case,
                        .trans = trans,
                    };
                    if ((flags & fmt.wf_has_fallback) != 0) r.fallback_kind = @fromBackingInt(@intCast(rd.byte()));
                    if ((flags & fmt.wf_has_word_trans) != 0) {
                        const wt_cnt: usize = rd.byte();
                        const wt_off: u16 = @intCast(word_trans.len);
                        var wt_mask: BitMask = fmt.empty_mask;
                        for (0..wt_cnt) |_| {
                            const w_idx = rd.byte();
                            _ = word_trans.push(.{ .word_idx = w_idx, .trans = rd.trans() });
                            const w = poolStr(pool, w_idx);
                            if (w.len > 0) fmt.setBit(&wt_mask, fmt.wtTag(w[0], w[w.len - 1], w.len, r.word_trans_fold));
                        }
                        r.wt_mask_idx = internMask(&guard_masks, wt_mask);
                        r.word_trans = .{ .off = wt_off, .len = @intCast(wt_cnt) };
                    }
                    if ((flags & fmt.wf_has_kind_trans) != 0) {
                        r.kind_trans_kind = @fromBackingInt(@intCast(rd.byte()));
                        r.kind_trans = rd.trans();
                    }
                    const n_checks: usize = flags >> 6;
                    if (n_checks > 0) {
                        const chk_off: u16 = @intCast(word_checks.len);
                        var adj_mask: BitMask = fmt.empty_mask;
                        var ws_mask: BitMask = fmt.empty_mask;
                        for (0..n_checks) |_| {
                            const chk_hdr = rd.byte();
                            const kind: TokenKind = @fromBackingInt(@intCast(rd.byte()));
                            const skip_t = rd.byte();
                            const guard_idx = rd.byte();
                            const pat_off = rd.u16le();
                            const chk_trans = if ((chk_hdr & fmt.wc_has_trans) != 0) rd.trans() else VMTrans{};
                            const when = chk_hdr & 3;
                            const consume = (chk_hdr & fmt.wc_consume) != 0;
                            const no_space = (chk_hdr & fmt.wc_no_space) != 0;
                            _ = word_checks.push(.{
                                .when = when,
                                .kind = kind,
                                .consume = consume,
                                .no_space = no_space,
                                .skip_table = skip_t,
                                .guard_mask = guard_idx,
                                .pat_off = pat_off,
                                .trans = chk_trans,
                            });
                            r.check_phases |= @as(u8, 1) << @intCast(when);
                            fmt.orMask(if (consume or no_space) &adj_mask else &ws_mask, pool.masks[guard_idx]);
                        }
                        r.checks = .{ .off = chk_off, .len = @intCast(n_checks) };
                        if (!fmt.maskIsEmpty(adj_mask)) r.check_adj_mask_idx = internMask(&guard_masks, adj_mask);
                        if (!fmt.maskIsEmpty(ws_mask)) r.check_ws_mask_idx = internMask(&guard_masks, ws_mask);
                    }
                    rule_refs[i] = .{ .op = op, .sub = @intCast(words.push(r)) };
                },
                fmt.op_number => {
                    const flags = rd.byte();
                    var r: fmt.NumRule = .{ .hdr = hdr, .prev_mask = prev_mask, .flags = flags, .trans = trans };
                    if ((flags & fmt.nf_has_suffix) != 0) {
                        r.suffix_mask = rd.byte();
                        r.suffix_pat = rd.u16le();
                    }
                    if ((flags & fmt.nf_dot_leading) != 0) fmt.setBit(&fm, '.') else for ('0'..'9' + 1) |ch| fmt.setBit(&fm, @intCast(ch));
                    rule_refs[i] = .{ .op = op, .sub = @intCast(nums.push(r)) };
                },
                fmt.op_quoted => {
                    const q_byte = rd.byte();
                    const emit: TokenKind = @fromBackingInt(@intCast(rd.byte()));
                    const flags = rd.byte();
                    const prefix_idx = if ((flags & fmt.qf_has_prefix) != 0) rd.byte() else fmt.no_mask;
                    const esc_flags = if ((flags & fmt.qf_has_esc_flags) != 0) rd.byte() else 0;
                    if (prefix_idx != fmt.no_mask) {
                        const prefix = poolStr(pool, prefix_idx);
                        if (prefix.len > 0) setFoldBit(&fm, prefix[0], (flags & fmt.qf_prefix_fold) != 0);
                    } else fmt.setBit(&fm, q_byte);
                    rule_refs[i] = .{ .op = op, .sub = @intCast(quoted.push(.{
                        .hdr = hdr,
                        .prev_mask = prev_mask,
                        .quote_byte = q_byte,
                        .emit = emit,
                        .flags = flags,
                        .esc_flags = esc_flags,
                        .trans = trans,
                        .prefix_idx = prefix_idx,
                    })) };
                },
                fmt.op_comment => {
                    const flags = rd.byte();
                    var r: fmt.CommentRule = .{ .hdr = hdr, .prev_mask = prev_mask, .flags = flags, .trans = trans };
                    if ((flags & fmt.cf_block) != 0) {
                        r.open_idx = rd.byte();
                        r.close_idx = rd.byte();
                        const open = poolStr(pool, r.open_idx);
                        if (open.len > 0) fmt.setBit(&fm, open[0]);
                    } else {
                        const entries = rd.take(rd.byte());
                        r.lits = str_idx.extend(entries);
                        for (entries) |s_idx| {
                            const s = poolStr(pool, s_idx);
                            if (s.len > 0) fmt.setBit(&fm, s[0]);
                        }
                    }
                    rule_refs[i] = .{ .op = op, .sub = @intCast(comments.push(r)) };
                },
                fmt.op_pat => {
                    fm = pool.masks[rd.byte()];
                    rule_refs[i] = .{ .op = op, .sub = @intCast(pats.push(.{ .hdr = hdr, .prev_mask = prev_mask, .trans = trans, .pat_off = rd.u16le() })) };
                },
                else => @compileError("unknown VM rule opcode"),
            }
            if ((fm[2] | fm[3]) != 0 and (fm[2] & fm[3]) != ~@as(u64, 0)) @compileError("non-uniform non-ASCII first mask");
            rule_first_masks[i] = fm;
        }

        const dec: Decoded = .{
            .pool = pool,
            .refs = &rule_refs,
            .hdrs = &rule_hdrs,
            .lits = lits.slice(),
            .words = words.slice(),
            .nums = nums.slice(),
            .quoted = quoted.slice(),
            .comments = comments.slice(),
            .str_idx = str_idx.slice(),
        };

        var fast_single: Buf(fmt.FastSingleLit, 512) = .{};
        var guards: Buf(fmt.FastGuard, 512) = .{};
        var chain_spans: Buf(Span, 512) = .{};
        var chain_data: Buf(u8, 2048) = .{};
        var modes: [num_modes]CompiledMode = undefined;

        for (0..num_modes) |mi| {
            var m: CompiledMode = .{};
            const mflags = rd.byte();
            const skip_spaces = (mflags & fmt.mf_skip_spaces) != 0;
            if ((mflags & fmt.mf_has_default_kind) != 0) m.default_kind = @fromBackingInt(@intCast(rd.byte()));
            if ((mflags & fmt.mf_has_newline_trans) != 0) m.newline_tr = rd.trans();
            if ((mflags & fmt.mf_has_default_trans) != 0) m.default_tr = rd.trans();
            const mode_rules = rd.take(rd.byte());

            var byte_rules: [129][32]u8 = undefined;
            var byte_lens: [129]u8 = @splat(0);
            for (mode_rules) |r_idx| {
                const fm = rule_first_masks[r_idx];
                for (0..2) |w| {
                    var bits = fm[w];
                    while (bits != 0) {
                        const b: u8 = @intCast((w << 6) | @ctz(bits));
                        bits &= bits - 1;
                        const clen = byte_lens[b];
                        if (clen > 0 and (byte_rules[b][clen - 1] == r_idx or dec.isUncondSingleByte(byte_rules[b][clen - 1], b))) continue;
                        byte_rules[b][clen] = r_idx;
                        byte_lens[b] = clen + 1;
                    }
                }
                if (fm[2] != 0) {
                    const clen = byte_lens[128];
                    if (clen == 0 or byte_rules[128][clen - 1] != r_idx) {
                        byte_rules[128][clen] = r_idx;
                        byte_lens[128] = clen + 1;
                    }
                }
            }

            // Pick the mode's single fast_ident WordRule (even if all bytes have an atLineStart prefix)
            var fast_ident_r_idx: u8 = fmt.no_rule;
            for (0..129) |bi| {
                if (byte_lens[bi] == 1 and dec.isFastIdent(byte_rules[bi][0])) {
                    fast_ident_r_idx = byte_rules[bi][0];
                    break;
                }
            }
            if (fast_ident_r_idx == fmt.no_rule) {
                for (0..129) |bi| {
                    const clen = byte_lens[bi];
                    if (clen >= 2 and dec.isFastIdent(byte_rules[bi][clen - 1])) {
                        fast_ident_r_idx = byte_rules[bi][clen - 1];
                        break;
                    }
                }
            }
            if (fast_ident_r_idx != fmt.no_rule) m.fast_ident_idx = rule_refs[fast_ident_r_idx].sub;

            // Pre-populate default / whitespace / newline actions for bytes with 0 rules
            const merge_ws_nl = skip_spaces and byte_lens['\n'] == 0 and m.newline_tr.op == fmt.tr_stay;
            const def_act: u8 = if (m.default_tr.op == fmt.tr_pop_reconsume or m.default_tr.op == fmt.tr_set_reconsume) fmt.act_pop_reconsume else fmt.act_default_run;
            m.action = @splat(def_act);
            if (skip_spaces) {
                const ws_act: u8 = if (merge_ws_nl) fmt.act_skip_ws_nl else fmt.act_skip_ws;
                m.action[' '] = ws_act;
                m.action['\t'] = ws_act;
                m.action['\r'] = ws_act;
            }
            m.action['\n'] = if (merge_ws_nl)
                fmt.act_skip_ws_nl
            else if (m.newline_tr.op == fmt.tr_stay and m.default_kind != .plain and m.default_tr.op == fmt.tr_stay)
                fmt.act_default_run
            else
                fmt.act_newline;

            m.fast_single_off = @intCast(fast_single.len);
            m.guards_off = @intCast(guards.len);
            m.chains_off = @intCast(chain_spans.len);

            for (0..129) |bi| {
                const clen = byte_lens[bi];
                if (clen == 0) continue;
                const b: u8 = @intCast(bi);
                const cs = byte_rules[bi][0..clen];

                if (clen == 1) {
                    const r_idx = cs[0];
                    if (r_idx == fast_ident_r_idx) {
                        m.action[bi] = fmt.act_ident;
                        continue;
                    }
                    if (dec.plainSingleLit(r_idx, b)) |cand| {
                        if (cand.trans.op == fmt.tr_stay and cand.emit != .plain) {
                            m.action[bi] = fmt.act_emit_single_base + @as(u8, @intCast(@backingInt(cand.emit)));
                            continue;
                        }
                        const mode_sl = fast_single.data[m.fast_single_off..fast_single.len];
                        const slot: ?usize = findSlot(fmt.FastSingleLit, mode_sl, cand) orelse blk: {
                            if (mode_sl.len >= fmt.max_emit_trans_slots) break :blk null;
                            _ = fast_single.push(cand);
                            break :blk mode_sl.len;
                        };
                        if (slot) |s| {
                            m.action[bi] = fmt.act_emit_trans_base + @as(u8, @intCast(s));
                            continue;
                        }
                    }
                    if (r_idx < fmt.max_direct_rules) {
                        m.action[bi] = fmt.act_direct_base + r_idx;
                        continue;
                    }
                }

                // Multi-rule candidate list: try unified GUARD_BASE (IdentGuard, LitGuard, or atLineStart prefix)
                var guard_assigned = false;
                if (clen >= 2) {
                    const last_r = cs[clen - 1];
                    const fb: ?struct { emit: u8, trans: VMTrans } = if (last_r == fast_ident_r_idx)
                        .{ .emit = fmt.guard_fallback_ident, .trans = .{} }
                    else if (dec.plainSingleLit(last_r, b)) |sl|
                        .{ .emit = @intCast(@backingInt(sl.emit)), .trans = sl.trans }
                    else
                        null;

                    if (fb) |f| {
                        var has_ls = false;
                        var gmask: BitMask = fmt.empty_mask;
                        var prefix_ok = true;
                        for (cs[0 .. clen - 1]) |p_idx| {
                            if ((rule_hdrs[p_idx] & fmt.hdr_at_line_start) != 0) {
                                has_ls = true;
                            } else if (dec.ruleSecondBytes(p_idx, b)) |sub| {
                                fmt.orMask(&gmask, sub);
                            } else {
                                prefix_ok = false;
                                break;
                            }
                        }
                        if (prefix_ok and (has_ls or !fmt.maskIsEmpty(gmask))) {
                            const prefix = cs[0 .. clen - 1];
                            const mode_chains = chain_spans.data[m.chains_off..chain_spans.len];
                            const mode_guards = guards.data[m.guards_off..guards.len];
                            const ch_existing = findChain(mode_chains, chain_data.slice(), prefix);
                            const mask_idx: u16 = if (fmt.maskIsEmpty(gmask)) fmt.no_off else internMask(&guard_masks, gmask);
                            const g_flags: u8 = if (has_ls) fmt.guard_flag_line_start else 0;
                            const slot: ?usize = (if (ch_existing) |ci|
                                findSlot(fmt.FastGuard, mode_guards, .{
                                    .mask_idx = mask_idx,
                                    .chain_idx = @intCast(ci),
                                    .flags = g_flags,
                                    .fallback_emit = f.emit,
                                    .fallback_trans = f.trans,
                                })
                            else
                                null) orelse blk: {
                                if (mode_guards.len >= fmt.max_guard_slots or (ch_existing == null and mode_chains.len >= fmt.max_chains)) break :blk null;
                                const ci: usize = ch_existing orelse blk2: {
                                    _ = chain_spans.push(chain_data.extend(prefix));
                                    break :blk2 mode_chains.len;
                                };
                                _ = guards.push(.{
                                    .mask_idx = mask_idx,
                                    .chain_idx = @intCast(ci),
                                    .flags = g_flags,
                                    .fallback_emit = f.emit,
                                    .fallback_trans = f.trans,
                                });
                                break :blk mode_guards.len;
                            };
                            if (slot) |s| {
                                m.action[bi] = fmt.act_guard_base + @as(u8, @intCast(s));
                                guard_assigned = true;
                            }
                        }
                    }
                }

                if (!guard_assigned) {
                    const mode_chains = chain_spans.data[m.chains_off..chain_spans.len];
                    const ci: usize = findChain(mode_chains, chain_data.slice(), cs) orelse blk: {
                        if (mode_chains.len >= fmt.max_chains) @compileError("mode chain count exceeded 32");
                        _ = chain_spans.push(chain_data.extend(cs));
                        break :blk mode_chains.len;
                    };
                    m.action[bi] = fmt.act_chain_base + @as(u8, @intCast(ci));
                }
            }

            if (m.action[128] == fmt.act_default_run) {
                var stop_cnt: usize = 0;
                var stops: [3]u8 = .{ 0, 0, 0 };
                for (0..128) |bi| {
                    if (m.action[bi] != fmt.act_default_run) {
                        if (stop_cnt < 3) stops[stop_cnt] = @intCast(bi);
                        stop_cnt += 1;
                        if (stop_cnt > 3) break;
                    }
                }
                if (stop_cnt <= 3) {
                    m.default_stop_cnt = @intCast(stop_cnt);
                    m.default_stops = stops;
                }
            }

            modes[mi] = m;
        }

        const f_rule_refs = rule_refs;
        const f_modes = modes;
        return .{
            .tables = if (table_specs.len > 0) &f_tables else &.{},
            .wt_blob = wt_blob,
            .wt_slots = wt_slots,
            .str_blob = pool.str_blob,
            .str_offs = pool.str_offs,
            .masks = pool.masks,
            .pat_code = pool.pat_code,
            .rule_refs = if (num_rules > 0) &f_rule_refs else &.{},
            .lits = lits.freeze(),
            .words = words.freeze(),
            .nums = nums.freeze(),
            .quoted = quoted.freeze(),
            .comments = comments.freeze(),
            .pats = pats.freeze(),
            .str_idx_pool = str_idx.freeze(),
            .word_trans_pool = word_trans.freeze(),
            .word_checks_pool = word_checks.freeze(),
            .fast_single_pool = fast_single.freeze(),
            .guard_pool = guards.freeze(),
            .guard_masks = guard_masks.freeze(),
            .chain_spans = chain_spans.freeze(),
            .chain_data = chain_data.freeze(),
            .modes = if (num_modes > 0) &f_modes else &.{},
            .embeds = embeds,
        };
    }
}

pub fn makeVMGrammar(comptime spec: VMSpec) Grammar {
    const compiled = comptime compileVMCore(spec.pool, spec.tables, spec.embeds, spec.code);
    const start_mode = spec.start_mode;
    return Grammar.init(spec.name, struct {
        fn scanFn(src: []const u8, e: *fmt.Emitter) void {
            scan.scanVMMode(src, &compiled, start_mode, e);
        }
    }.scanFn, spec.aliases);
}
