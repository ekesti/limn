const std = @import("std");
const cursor = @import("../cursor.zig");
const engine = @import("../engine.zig");
const fmt = @import("format.zig");
const scan = @import("scan.zig");

const BitMask = fmt.BitMask;
const CompiledVM = fmt.CompiledVM;
const Emitter = fmt.Emitter;
const TokenKind = fmt.TokenKind;
const findNL = fmt.findNL;
const hasBit = fmt.hasBit;
const matchPrefix = fmt.matchPrefix;

const act_flag_embed: u8 = 1 << 0;

pub const PatAction = struct {
    a: u32 = 0,
    b: u32 = 0,
    kind: TokenKind = .plain,
    mode_flags: u8 = 0,
    arg1: u8 = 0,
    arg2: u8 = 0,
    flags: u8 = 0,
};

const PatBT = struct {
    cur: u32,
    limit: u32,
    fail_pc: u16,
    n_acts: u8,
};

pub const OuterState = struct {
    mode: u8,
    stack: []const u8,
    trans: fmt.VMTrans,
};

pub inline fn execPatMatchEnd(
    src: []const u8,
    pos: usize,
    resumed: bool,
    cm: *const CompiledVM,
    off: u16,
) ?usize {
    return runPat(false, src, pos, src.len, off, resumed, cm, {}, {});
}

pub fn findUntil(
    src: []const u8,
    cur: usize,
    limit: usize,
    close_str: []const u8,
    fold: bool,
    after_mask: ?BitMask,
) ?usize {
    const clen = close_str.len;
    if (clen == 0 or limit - cur < clen) return null;
    if (!fold and after_mask == null) {
        return if (std.mem.indexOf(u8, src[cur..limit], close_str)) |idx| cur + idx else null;
    }
    const end = limit - clen;
    const c0 = close_str[0];
    const fold_first = fold and std.ascii.isAlphabetic(c0);
    if (!fold_first) {
        var i = cur;
        while (i <= end) {
            const idx = std.mem.indexOfScalarPos(u8, src[0 .. end + 1], i, c0) orelse return null;
            i = idx;
            if (matchPrefix(src, i, close_str, fold) and
                (after_mask == null or i + clen >= limit or hasBit(after_mask.?, src[i + clen])))
            {
                return i;
            }
            i += 1;
        }
        return null;
    }
    const c0lo = c0 | 0x20;
    var i = cur;
    while (i <= end) : (i += 1) {
        if ((src[i] | 0x20) != c0lo) continue;
        if (!matchPrefix(src, i, close_str, true)) continue;
        if (after_mask == null or i + clen >= limit or hasBit(after_mask.?, src[i + clen])) return i;
    }
    return null;
}

inline fn trimRightHSpace(src: []const u8, a: usize, b_in: usize) usize {
    var b = b_in;
    while (b > a and (src[b - 1] == ' ' or src[b - 1] == '\t' or src[b - 1] == '\r')) b -= 1;
    return b;
}

inline fn readRelTarget(code: []const u8, pc_p: *usize, is8: bool) usize {
    const pc = pc_p.*;
    const rel: isize = if (is8) blk: {
        pc_p.* = pc + 1;
        break :blk @as(i8, @bitCast(code[pc]));
    } else blk: {
        pc_p.* = pc + 2;
        break :blk @as(i16, @bitCast(@as(u16, code[pc]) | (@as(u16, code[pc + 1]) << 8)));
    };
    return @intCast(@as(isize, @intCast(pc_p.*)) + rel);
}

noinline fn flushPatActs(
    src: []const u8,
    ab: []PatAction,
    marks: *const [16]u32,
    last_close: engine.CloseCond,
    outer: ?OuterState,
    cm: *const CompiledVM,
    em: *Emitter,
) void {
    var si: usize = 1;
    while (si < ab.len) : (si += 1) {
        if (ab[si - 1].a <= ab[si].a) continue;
        const act = ab[si];
        var sj = si;
        while (sj > 0 and ab[sj - 1].a > act.a) : (sj -= 1) {
            ab[sj] = ab[sj - 1];
        }
        ab[sj] = act;
    }

    for (ab) |act| {
        if (em.stopped()) break;
        const a: usize = act.a;
        const b: usize = act.b;
        if (b <= a) continue;
        if ((act.flags & act_flag_embed) != 0) {
            const mode = act.mode_flags & fmt.pef_mode_mask;
            const tracked = (act.mode_flags & fmt.pef_tracked) != 0;
            const base_frame: ?engine.EmbedFrame = if (tracked and last_close.tag != 0 and outer != null and em.checkpointsActive() and em.canPushEmbedFrame()) blk: {
                var cc = last_close;
                if (cc.tag == 2) {
                    cc.close_kind = @fromBackingInt(@intCast(act.mode_flags >> fmt.pef_close_kind_shift));
                }
                const os = outer.?;
                break :blk scan.buildPostFrame(os.mode, os.stack, os.trans, cc);
            } else null;

            switch (mode) {
                0 => {
                    const fb: TokenKind = @fromBackingInt(@intCast(act.arg2));
                    var frame = base_frame;
                    if (frame) |*fr| fr.target = .{ .tag = 1, .idx = act.arg1, .fallback = fb };
                    scan.dispatchEmbed(src, a, b, 1, act.arg1, "", fb, frame, false, cm, em);
                },
                1, 2 => {
                    const lang = if (mode == 1) cm.str(act.arg1) else src[marks[act.arg1]..marks[act.arg2]];
                    if (lang.len == 0) {
                        em.emitVM(a, b, .plain);
                        continue;
                    }
                    var frame: ?engine.EmbedFrame = null;
                    if (base_frame) |bf| {
                        if (lang.len <= engine.max_embed_lang) {
                            var fr = bf;
                            fr.target = .{ .tag = 2, .fallback = .plain, .lang_len = @intCast(lang.len) };
                            @memcpy(fr.target.lang[0..lang.len], lang);
                            frame = fr;
                        }
                    }
                    scan.dispatchEmbed(src, a, b, 2, 0, lang, .plain, frame, false, cm, em);
                },
                3 => {
                    const fb: TokenKind = @fromBackingInt(@intCast(act.arg2));
                    var frame = base_frame;
                    if (frame) |*fr| fr.target = .{ .tag = 3, .idx = act.arg1, .fallback = fb };
                    scan.dispatchEmbed(src, a, b, 3, act.arg1, "", fb, frame, false, cm, em);
                },
                else => {},
            }
        } else if (act.kind != .plain) {
            em.emitVM(a, b, act.kind);
        }
    }
}

pub fn runPat(
    comptime emit_mode: bool,
    src: []const u8,
    start_pos: usize,
    limit_in: usize,
    start_off: u16,
    resumed: bool,
    cm: *const CompiledVM,
    em: if (emit_mode) *Emitter else void,
    outer: if (emit_mode) ?OuterState else void,
) ?usize {
    const code = cm.pat_code;
    var pc: usize = start_off;
    var cur = start_pos;
    var limit = limit_in;
    var marks: [16]u32 = undefined;
    var acts: if (emit_mode) [16]PatAction else void = undefined;
    var n_acts: usize = 0;
    var bt: [16]PatBT = undefined;
    var sp: usize = 0;
    var last_close: if (emit_mode) engine.CloseCond else void = if (emit_mode) .{} else {};

    while (true) {
        const op = code[pc];
        pc += 1;
        var failed = false;

        switch (op) {
            fmt.pat_op_ret => {
                if (emit_mode and n_acts > 0) {
                    flushPatActs(src, acts[0..n_acts], &marks, last_close, outer, cm, em);
                }
                return cur;
            },

            fmt.pat_op_byte => {
                const b = code[pc];
                pc += 1;
                if (cur >= limit or src[cur] != b) {
                    failed = true;
                } else {
                    cur += 1;
                }
            },

            fmt.pat_op_lit, fmt.pat_op_lit_fold => {
                const s = cm.str(code[pc]);
                pc += 1;
                if (limit - cur < s.len or !matchPrefix(src, cur, s, op == fmt.pat_op_lit_fold)) {
                    failed = true;
                } else {
                    cur += s.len;
                }
            },

            fmt.pat_op_class => {
                const m = cm.masks[code[pc]];
                pc += 1;
                if (cur >= limit or !hasBit(m, src[cur])) {
                    failed = true;
                } else {
                    cur = if (src[cur] >= 0x80) @min(fmt.skipUTF8Char(src, cur), limit) else cur + 1;
                }
            },

            fmt.pat_op_span0, fmt.pat_op_span1 => {
                const m = cm.masks[code[pc]];
                pc += 1;
                const start = cur;
                while (cur < limit and hasBit(m, src[cur])) cur += 1;
                if (op == fmt.pat_op_span1 and cur == start) failed = true;
            },

            fmt.pat_op_span_range => {
                const m = cm.masks[code[pc]];
                const min_len: usize = code[pc + 1];
                const max_len: usize = code[pc + 2];
                pc += 3;
                var count: usize = 0;
                while (cur < limit and (max_len == 0 or count < max_len)) {
                    const b = src[cur];
                    if (!hasBit(m, b)) break;
                    cur = if (b >= 0x80) @min(fmt.skipUTF8Char(src, cur), limit) else cur + 1;
                    count += 1;
                }
                if (count < min_len) failed = true;
            },

            fmt.pat_op_any_utf8 => {
                if (cur >= limit) {
                    failed = true;
                } else {
                    cur = @min(fmt.skipUTF8Char(src, cur), limit);
                }
            },

            fmt.pat_op_assert => {
                const kind = code[pc];
                pc += 1;
                const ok = switch (kind) {
                    0 => cur >= limit,
                    1 => cur >= limit or src[cur] == '\n' or (src[cur] == '\r' and cur + 1 < limit and src[cur + 1] == '\n'),
                    2 => cur == 0 and !resumed,
                    3 => cur >= limit or fmt.isWordSpace(src[cur]),
                    else => false,
                };
                if (!ok) failed = true;
            },

            fmt.pat_op_choice8, fmt.pat_op_choice16 => {
                const fail_pc = readRelTarget(code, &pc, op == fmt.pat_op_choice8);
                const next_op = code[pc];
                if (next_op == fmt.pat_op_byte) {
                    if (cur >= limit or src[cur] != code[pc + 1]) {
                        pc = fail_pc;
                        continue;
                    }
                } else if (next_op == fmt.pat_op_lit) {
                    const s = cm.str(code[pc + 1]);
                    if (limit - cur < s.len or (s.len > 0 and src[cur] != s[0])) {
                        pc = fail_pc;
                        continue;
                    }
                }
                if (sp < bt.len) {
                    bt[sp] = .{
                        .cur = @intCast(cur),
                        .limit = @intCast(limit),
                        .fail_pc = @intCast(fail_pc),
                        .n_acts = @intCast(n_acts),
                    };
                    sp += 1;
                }
            },

            fmt.pat_op_commit8, fmt.pat_op_commit16 => {
                const target = readRelTarget(code, &pc, op == fmt.pat_op_commit8);
                if (sp > 0) sp -= 1;
                pc = target;
            },

            fmt.pat_op_look => {
                const hdr = code[pc];
                pc += 1;
                const neg = (hdr & 1) != 0;
                const sub_len: usize = if ((hdr & 2) != 0) blk: {
                    const l = @as(u16, code[pc]) | (@as(u16, code[pc + 1]) << 8);
                    pc += 2;
                    break :blk l;
                } else blk: {
                    const l = code[pc];
                    pc += 1;
                    break :blk l;
                };
                const sub_start = pc;
                pc = sub_start + sub_len;
                const matched = if (sub_len == 3) switch (code[sub_start]) {
                    fmt.pat_op_byte => cur < limit and src[cur] == code[sub_start + 1],
                    fmt.pat_op_class => cur < limit and hasBit(cm.masks[code[sub_start + 1]], src[cur]),
                    fmt.pat_op_lit => blk: {
                        const s = cm.str(code[sub_start + 1]);
                        break :blk limit - cur >= s.len and std.mem.eql(u8, src[cur .. cur + s.len], s);
                    },
                    else => runPat(false, src, cur, limit, @intCast(sub_start), resumed, cm, {}, {}) != null,
                } else runPat(false, src, cur, limit, @intCast(sub_start), resumed, cm, {}, {}) != null;
                if (matched == neg) failed = true;
            },

            fmt.pat_op_mark => {
                marks[code[pc]] = @intCast(cur);
                pc += 1;
            },

            fmt.pat_op_emit_cur, fmt.pat_op_emit_span => {
                const a: usize = marks[code[pc]];
                var b: usize = if (op == fmt.pat_op_emit_cur) cur else marks[code[pc + 1]];
                const kf = if (op == fmt.pat_op_emit_cur) code[pc + 1] else code[pc + 2];
                pc += if (op == fmt.pat_op_emit_cur) 2 else 3;
                if ((kf & 0x80) != 0) {
                    b = trimRightHSpace(src, a, b);
                    if (b <= a) failed = true;
                }
                if (emit_mode and !failed and n_acts < acts.len) {
                    acts[n_acts] = .{
                        .a = @intCast(a),
                        .b = @intCast(b),
                        .kind = @fromBackingInt(@intCast(kf & 0x7f)),
                    };
                    n_acts += 1;
                }
            },

            fmt.pat_op_emit_table => {
                const a: usize = marks[code[pc]];
                var b: usize = marks[code[pc + 1]];
                const la: usize = marks[code[pc + 2]];
                var lb: usize = marks[code[pc + 3]];
                const t_idx = code[pc + 4];
                const fb: TokenKind = @fromBackingInt(@intCast(code[pc + 5]));
                const flags = code[pc + 6];
                pc += 7;
                if ((flags & 1) != 0) {
                    b = trimRightHSpace(src, a, b);
                    lb = trimRightHSpace(src, la, lb);
                    if (b <= a) failed = true;
                }
                if (!failed) {
                    var k = cm.tableLookup(t_idx, src[la..lb]);
                    if (k == .plain) {
                        if ((flags & 2) != 0) {
                            failed = true;
                        } else {
                            k = fb;
                        }
                    }
                    if (emit_mode and !failed and n_acts < acts.len) {
                        acts[n_acts] = .{ .a = @intCast(a), .b = @intCast(b), .kind = k };
                        n_acts += 1;
                    }
                }
            },

            fmt.pat_op_embed => {
                if (emit_mode) {
                    const a = marks[code[pc]];
                    const b = marks[code[pc + 1]];
                    const mode_flags = code[pc + 2];
                    const arg1 = code[pc + 3];
                    const arg2 = code[pc + 4];
                    if (n_acts < acts.len) {
                        acts[n_acts] = .{
                            .a = a,
                            .b = b,
                            .mode_flags = mode_flags,
                            .arg1 = arg1,
                            .arg2 = arg2,
                            .flags = act_flag_embed,
                        };
                        n_acts += 1;
                    }
                }
                pc += 5;
            },

            fmt.pat_op_balanced => {
                @branchHint(.cold);
                if (!execBalanced(src, &cur, limit, code, &pc, &marks, resumed, cm)) {
                    failed = true;
                }
            },

            fmt.pat_op_until => {
                @branchHint(.cold);
                const close_idx = code[pc];
                const flags = code[pc + 1];
                pc += 2;
                var after_mask_idx: u8 = fmt.no_mask;
                var after_mask: ?BitMask = null;
                if ((flags & 2) != 0) {
                    after_mask_idx = code[pc];
                    after_mask = cm.masks[after_mask_idx];
                    pc += 1;
                }
                const end_slot = code[pc];
                pc += 1;
                const close_str = cm.str(close_idx);
                const end_pos: usize = if (findUntil(src, cur, limit, close_str, (flags & 1) != 0, after_mask)) |idx|
                    if ((flags & 4) != 0) idx + close_str.len else idx
                else
                    limit;
                marks[end_slot] = @intCast(end_pos);
                cur = end_pos;
                if (emit_mode and (flags & 4) == 0 and outer != null) {
                    last_close = .{
                        .tag = 1,
                        .a = close_idx,
                        .b = after_mask_idx,
                        .flags = flags,
                    };
                }
            },

            fmt.pat_op_scan_delim_close => {
                @branchHint(.cold);
                const cap_start: usize = marks[code[pc]];
                const cap_end: usize = marks[code[pc + 1]];
                const pre_idx = code[pc + 2];
                const post_b = code[pc + 3];
                const flags = code[pc + 4];
                const body_end_slot = code[pc + 5];
                const close_end_slot = code[pc + 6];
                pc += 7;
                const r = scanDelimClose(src, cur, limit, cap_start, cap_end, pre_idx, post_b, flags, cm);
                marks[body_end_slot] = @intCast(r[0]);
                marks[close_end_slot] = @intCast(r[1]);
                cur = r[1];
            },

            fmt.pat_op_scan_line_close => {
                @branchHint(.cold);
                const cap_start: usize = marks[code[pc]];
                const cap_end: usize = marks[code[pc + 1]];
                const flags = code[pc + 2];
                const max_lead = code[pc + 3];
                const body_end_slot = code[pc + 4];
                const close_end_slot = code[pc + 5];
                pc += 6;
                const r = scanLineClose(src, cur, limit, src[cap_start..cap_end], flags, max_lead);
                marks[body_end_slot] = @intCast(r[0]);
                marks[close_end_slot] = @intCast(r[1]);
                cur = r[1];
                if (emit_mode and outer != null) {
                    const cap_len = cap_end - cap_start;
                    if ((flags & fmt.plc_fence_repeat) != 0) {
                        if (cap_len > 0 and cap_len <= 255) {
                            last_close = .{
                                .tag = 2,
                                .a = src[cap_start],
                                .b = @intCast(cap_len),
                                .max_lead = max_lead,
                                .flags = flags,
                            };
                        } else {
                            last_close = .{};
                        }
                    } else if (cap_len > 0 and cap_len <= engine.max_close_delim) {
                        last_close = .{
                            .tag = 2,
                            .flags = flags,
                            .delim_len = @intCast(cap_len),
                        };
                        @memcpy(last_close.delim[0..cap_len], src[cap_start..cap_end]);
                    } else {
                        last_close = .{};
                    }
                }
            },

            fmt.pat_op_scan_indent_block => {
                @branchHint(.cold);
                const block_start: usize = marks[code[pc]];
                const id_a = code[pc + 1];
                const id_b = code[pc + 2];
                const prefix_b = code[pc + 3];
                const start_slot = code[pc + 4];
                const end_slot = code[pc + 5];
                pc += 6;
                const r = scanIndentBlock(src, cur, limit, block_start, id_a, id_b, prefix_b, &marks);
                marks[start_slot] = @intCast(r[0]);
                marks[end_slot] = @intCast(r[1]);
                cur = r[1];
            },

            fmt.pat_op_set_limit => {
                const max_bytes: usize = @as(u16, code[pc]) | (@as(u16, code[pc + 1]) << 8);
                pc += 2;
                if (limit - cur > max_bytes) {
                    var cap = cur + max_bytes;
                    while (cap > cur and (src[cap] & 0xc0) == 0x80) cap -= 1;
                    limit = cap;
                }
            },

            fmt.pat_op_std_num => {
                if (cur >= limit or (!cursor.isDigit(src[cur]) and (src[cur] != '.' or cur + 1 >= limit or !cursor.isDigit(src[cur + 1])))) {
                    failed = true;
                } else {
                    cur = @min(cursor.scanNumber(src, cur), limit);
                }
            },

            fmt.pat_op_scan_escape => {
                const esc_flags = code[pc];
                pc += 1;
                if (cur >= limit) {
                    failed = true;
                } else {
                    cur = @min(cursor.scanEscape(src, cur, esc_flags), limit);
                }
            },

            else => return null,
        }

        if (failed) {
            if (sp == 0) return null;
            sp -= 1;
            const f = bt[sp];
            cur = f.cur;
            limit = f.limit;
            pc = f.fail_pc;
            n_acts = f.n_acts;
            if (emit_mode) last_close = .{};
        }
    }
}

noinline fn execBalanced(
    src: []const u8,
    cur_p: *usize,
    limit: usize,
    code: []const u8,
    pc_p: *usize,
    marks: *[16]u32,
    resumed: bool,
    cm: *const CompiledVM,
) bool {
    var pc = pc_p.*;
    const open_b = code[pc];
    const close_b = code[pc + 1];
    const flags = code[pc + 2];
    pc += 3;
    const require_close = (flags & 1) != 0;
    var stop_mask: ?BitMask = null;
    if ((flags & 2) != 0) {
        stop_mask = cm.masks[code[pc]];
        pc += 1;
    }
    var skip_guard: ?BitMask = null;
    var skip_off: u16 = 0;
    if ((flags & 4) != 0) {
        skip_guard = cm.masks[code[pc]];
        skip_off = @as(u16, code[pc + 1]) | (@as(u16, code[pc + 2]) << 8);
        pc += 3;
    }
    const inner_slot = code[pc];
    const outer_slot = code[pc + 1];
    pc += 2;
    pc_p.* = pc;

    var cur = cur_p.*;
    var depth: usize = 1;
    var hit_stop = false;
    while (cur < limit and depth > 0) {
        const ch = src[cur];
        if (skip_guard) |sg| {
            if (hasBit(sg, ch)) {
                if (runPat(false, src, cur, limit, skip_off, resumed, cm, {}, {})) |next| {
                    if (next > cur) {
                        cur = next;
                        continue;
                    }
                }
            }
        }
        if (stop_mask) |sm| {
            if (hasBit(sm, ch)) {
                hit_stop = true;
                break;
            }
        }
        if (ch == open_b) {
            depth += 1;
        } else if (ch == close_b) {
            depth -= 1;
        }
        cur += 1;
    }
    cur_p.* = cur;
    if (depth == 0) {
        marks[inner_slot] = @intCast(cur - 1);
        marks[outer_slot] = @intCast(cur);
        return true;
    }
    if (require_close or hit_stop) return false;
    marks[inner_slot] = @intCast(cur);
    marks[outer_slot] = @intCast(cur);
    return true;
}

pub fn scanFenceClose(
    src: []const u8,
    cur: usize,
    limit: usize,
    cap_ch: u8,
    cap_len: usize,
    max_lead: usize,
) struct { usize, usize } {
    var pos = cur;
    while (pos < limit) {
        const le = findNL(src, pos, limit);
        var j = pos;
        while (j < le and j < pos + max_lead and src[j] == ' ') j += 1;
        var cnt: usize = 0;
        while (j + cnt < le and src[j + cnt] == cap_ch) cnt += 1;
        if (cnt >= cap_len and trimRightHSpace(src, j + cnt, le) == j + cnt) return .{ pos, le };
        if (le == limit) break;
        pos = le + 1;
    }
    return .{ limit, limit };
}

noinline fn scanDelimClose(
    src: []const u8,
    cur: usize,
    limit: usize,
    cap_start: usize,
    cap_end: usize,
    pre_idx: u8,
    post_b: u8,
    flags: u8,
    cm: *const CompiledVM,
) struct { usize, usize } {
    const cap_str = src[cap_start..cap_end];
    const cap_len = cap_end - cap_start;
    if ((flags & 1) != 0) {
        const le = findNL(src, cur, limit);
        if (std.mem.indexOf(u8, src[cur..le], cap_str)) |idx| {
            const end = cur + idx + cap_len;
            return .{ end, end };
        }
        if (cur < le) return .{ le, le };
        return .{ cap_start, cur };
    }
    const pre_str = cm.str(pre_idx);
    const pre_len = pre_str.len;
    const need_post: usize = if (post_b != 0) 1 else 0;
    var pos = cur;
    while (pos < limit) {
        const rel = (if (pre_len == 1)
            std.mem.indexOfScalar(u8, src[pos..limit], pre_str[0])
        else
            std.mem.indexOf(u8, src[pos..limit], pre_str)) orelse break;
        const q_pos = pos + rel + pre_len;
        if (q_pos + cap_len + need_post <= limit and
            std.mem.eql(u8, src[q_pos .. q_pos + cap_len], cap_str) and
            (need_post == 0 or src[q_pos + cap_len] == post_b))
        {
            return .{ pos + rel, q_pos + cap_len + need_post };
        }
        pos += rel + 1;
    }
    return .{ limit, limit };
}

pub noinline fn scanLineClose(
    src: []const u8,
    cur: usize,
    limit: usize,
    cap_str: []const u8,
    flags: u8,
    max_lead: usize,
) struct { usize, usize } {
    if ((flags & fmt.plc_fence_repeat) != 0) {
        if (cap_str.len == 0) return .{ limit, limit };
        return scanFenceClose(src, cur, limit, cap_str[0], cap_str.len, max_lead);
    }
    const cap_len = cap_str.len;
    const strip_space = (flags & fmt.plc_strip_space) != 0;
    const strip_tab = (flags & fmt.plc_strip_tab) != 0;
    const allow_trail = (flags & fmt.plc_allow_trail) != 0;
    var pos = cur;
    while (pos < limit) {
        const le = findNL(src, pos, limit);
        var j = pos;
        if (strip_space or strip_tab) {
            while (j < le and ((strip_space and src[j] == ' ') or (strip_tab and src[j] == '\t'))) j += 1;
        }
        var content_end = le;
        if (content_end > j and src[content_end - 1] == '\r') content_end -= 1;
        if (allow_trail) {
            if (content_end - j >= cap_len and std.mem.eql(u8, src[j .. j + cap_len], cap_str)) {
                const after = j + cap_len;
                const is_word = if (after < content_end) blk: {
                    const b = src[after];
                    break :blk (b >= 'a' and b <= 'z') or (b >= 'A' and b <= 'Z') or (b >= '0' and b <= '9') or b == '_' or b >= 0x80;
                } else false;
                if (!is_word) {
                    return .{ pos, if (after == content_end) le else after };
                }
            }
        } else if (content_end - j == cap_len and std.mem.eql(u8, src[j..content_end], cap_str)) {
            return .{ pos, le };
        }
        if (le == limit) break;
        pos = le + 1;
    }
    return .{ limit, limit };
}

noinline fn scanIndentBlock(
    src: []const u8,
    cur: usize,
    limit: usize,
    block_start: usize,
    id_a: u8,
    id_b: u8,
    prefix_b: u8,
    marks: *const [16]u32,
) struct { usize, usize } {
    var hdr_end = cur;
    if (hdr_end > 0 and src[hdr_end - 1] == '\n') hdr_end -= 1;
    var hdr_start = hdr_end;
    while (hdr_start > 0 and src[hdr_start - 1] != '\n') hdr_start -= 1;
    const allow_tab = prefix_b == 0;
    var parent_indent: usize = 0;
    while (hdr_start + parent_indent < hdr_end and
        (src[hdr_start + parent_indent] == ' ' or (allow_tab and src[hdr_start + parent_indent] == '\t')))
    {
        parent_indent += 1;
    }
    if (prefix_b != 0) {
        while (hdr_start + parent_indent + 1 < block_start and
            src[hdr_start + parent_indent] == prefix_b and
            src[hdr_start + parent_indent + 1] == ' ')
        {
            var q = hdr_start + parent_indent + 1;
            while (q < block_start and src[q] == ' ') q += 1;
            if (q < block_start) {
                parent_indent = q - hdr_start;
            } else {
                break;
            }
        }
    }
    var min_indent: ?usize = null;
    if (id_a != 0xff) {
        const cap_start: usize = marks[id_a];
        const cap_end: usize = marks[id_b];
        if (cap_end == cap_start + 1 and src[cap_start] >= '1' and src[cap_start] <= '9') {
            min_indent = parent_indent + (src[cap_start] - '0');
        }
    }
    if (min_indent == null and allow_tab) min_indent = parent_indent + 1;
    var first_start: ?usize = null;
    var last_content_end = cur;
    var pos = cur;
    while (pos < limit) {
        const le = findNL(src, pos, limit);
        var indent: usize = 0;
        while (pos + indent < le and (src[pos + indent] == ' ' or (allow_tab and src[pos + indent] == '\t'))) {
            indent += 1;
        }
        var k = pos + indent;
        while (k < le and (src[k] == ' ' or src[k] == '\t' or src[k] == '\r')) k += 1;
        if (k == le) {
            if (le == limit) break;
            pos = le + 1;
            continue;
        }
        if (min_indent == null) {
            if (indent <= parent_indent) break;
            min_indent = indent;
        } else if (indent < min_indent.?) {
            break;
        }
        var content_end = le;
        if (content_end > pos and src[content_end - 1] == '\r') content_end -= 1;
        if (first_start == null) first_start = pos + indent;
        last_content_end = content_end;
        if (le == limit) break;
        pos = le + 1;
    }
    if (first_start) |fs| return .{ fs, last_content_end };
    return .{ cur, cur };
}
