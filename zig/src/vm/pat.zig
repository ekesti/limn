const std = @import("std");
const cursor = @import("../cursor.zig");
const fmt = @import("format.zig");
const scan = @import("scan.zig");

const BitMask = fmt.BitMask;
const CompiledVM = fmt.CompiledVM;
const Emitter = fmt.Emitter;
const TokenKind = fmt.TokenKind;
const findNL = fmt.findNL;
const hasBit = fmt.hasBit;
const isWordSpace = fmt.isWordSpace;
const matchPrefix = fmt.matchPrefix;
const pat_op_any_utf8 = fmt.pat_op_any_utf8;
const pat_op_assert = fmt.pat_op_assert;
const pat_op_balanced = fmt.pat_op_balanced;
const pat_op_choice = fmt.pat_op_choice;
const pat_op_class = fmt.pat_op_class;
const pat_op_commit = fmt.pat_op_commit;
const pat_op_embed = fmt.pat_op_embed;
const pat_op_emit = fmt.pat_op_emit;
const pat_op_emit_table = fmt.pat_op_emit_table;
const pat_op_jump = fmt.pat_op_jump;
const pat_op_lit = fmt.pat_op_lit;
const pat_op_lit_fold = fmt.pat_op_lit_fold;
const pat_op_look = fmt.pat_op_look;
const pat_op_mark = fmt.pat_op_mark;
const pat_op_ret = fmt.pat_op_ret;
const pat_op_scan_delim_close = fmt.pat_op_scan_delim_close;
const pat_op_scan_escape = fmt.pat_op_scan_escape;
const pat_op_scan_fence_close = fmt.pat_op_scan_fence_close;
const pat_op_scan_indent_block = fmt.pat_op_scan_indent_block;
const pat_op_scan_line_close = fmt.pat_op_scan_line_close;
const pat_op_set_limit = fmt.pat_op_set_limit;
const pat_op_span = fmt.pat_op_span;
const pat_op_std_num = fmt.pat_op_std_num;
const pat_op_until = fmt.pat_op_until;
const skipUTF8Char = fmt.skipUTF8Char;

const act_flag_embed: u8 = 1 << 0;

pub const PatAction = struct {
    a: u32 = 0,
    b: u32 = 0,
    kind: TokenKind = .plain,
    mode: u8 = 0,
    arg1: u8 = 0,
    arg2: u8 = 0,
    flags: u8 = 0,
};

const PatBT = struct {
    cur: u32 = 0,
    limit: u32 = 0,
    fail_pc: u16 = 0,
    n_acts: u8 = 0,
};

pub inline fn execPatMatchEnd(src: []const u8, pos: usize, cm: *const CompiledVM, off: u16) ?usize {
    return runPat(src, pos, src.len, off, cm, null, null);
}

fn findUntil(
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

pub fn runPat(
    src: []const u8,
    start_pos: usize,
    limit_in: usize,
    start_off: u16,
    cm: *const CompiledVM,
    e: ?*Emitter,
    acts: ?*[16]PatAction,
) ?usize {
    const code = cm.pat_code;
    var pc: usize = start_off;
    var cur = start_pos;
    var limit = limit_in;
    var marks: [16]usize = @splat(0);
    var n_acts: usize = 0;
    var bt: [16]PatBT = undefined;
    var sp: usize = 0;

    while (true) {
        const op = code[pc];
        pc += 1;
        var failed = false;

        switch (op) {
            pat_op_ret => {
                if (e) |em| {
                    if (acts) |ab| {
                        var si: usize = 1;
                        while (si < n_acts) : (si += 1) {
                            if (ab[si - 1].a <= ab[si].a) continue;
                            const act = ab[si];
                            var sj = si;
                            while (sj > 0 and ab[sj - 1].a > act.a) : (sj -= 1) {
                                ab[sj] = ab[sj - 1];
                            }
                            ab[sj] = act;
                        }
                        for (ab[0..n_acts]) |*act| {
                            const a: usize = act.a;
                            const b: usize = act.b;
                            if (b <= a) continue;
                            if ((act.flags & act_flag_embed) != 0) {
                                switch (act.mode) {
                                    0 => {
                                        em.embed(src, a, b, cm.embeds[act.arg1](), @fromBackingInt(@intCast(act.arg2)));
                                    },
                                    1 => {
                                        const g = em.lookup(cm.strings[act.arg1]);
                                        em.embed(src, a, b, g, .plain);
                                    },
                                    2 => {
                                        const lang = src[marks[act.arg1]..marks[act.arg2]];
                                        if (lang.len > 0) {
                                            em.embed(src, a, b, em.lookup(lang), .plain);
                                        } else {
                                            em.emit(a, b, .plain);
                                        }
                                    },
                                    3 => {
                                        const Ctx = struct { vm: *const CompiledVM, start_mode: u8 };
                                        em.embedWith(
                                            src,
                                            a,
                                            b,
                                            @fromBackingInt(@intCast(act.arg2)),
                                            Ctx{ .vm = cm, .start_mode = act.arg1 },
                                            struct {
                                                fn run(ctx: Ctx, sub: []const u8, child: *Emitter) void {
                                                    scan.scanVMMode(sub, ctx.vm, ctx.start_mode, child);
                                                }
                                            }.run,
                                        );
                                    },
                                    else => {},
                                }
                            } else if (act.kind != .plain) {
                                em.emit(a, b, act.kind);
                            }
                        }
                    }
                }
                return cur;
            },

            pat_op_lit => {
                const s = cm.strings[code[pc]];
                pc += 1;
                const slen = s.len;
                if (limit - cur < slen or
                    (slen == 1 and src[cur] != s[0]) or
                    (slen > 1 and !std.mem.eql(u8, src[cur .. cur + slen], s)))
                {
                    failed = true;
                } else {
                    cur += slen;
                }
            },

            pat_op_lit_fold => {
                const s = cm.strings[code[pc]];
                pc += 1;
                if (limit - cur < s.len or !matchPrefix(src, cur, s, true)) {
                    failed = true;
                } else {
                    cur += s.len;
                }
            },

            pat_op_class => {
                const m = cm.masks[code[pc]];
                pc += 1;
                if (cur >= limit or !hasBit(m, src[cur])) {
                    failed = true;
                } else {
                    cur += 1;
                }
            },

            pat_op_span => {
                const m = cm.masks[code[pc]];
                const min_len: usize = code[pc + 1];
                const max_len: usize = code[pc + 2];
                pc += 3;
                const start = cur;
                const end_lim = if (max_len > 0) @min(limit, cur + max_len) else limit;
                while (cur < end_lim and hasBit(m, src[cur])) cur += 1;
                if (cur - start < min_len) failed = true;
            },

            pat_op_any_utf8 => {
                if (cur >= limit) {
                    failed = true;
                } else {
                    cur = @min(skipUTF8Char(src, cur), limit);
                }
            },

            pat_op_assert => {
                const kind = code[pc];
                pc += 1;
                const ok = switch (kind) {
                    0 => cur >= limit,
                    1 => cur >= limit or src[cur] == '\n',
                    2 => cur == 0,
                    3 => cur >= limit or isWordSpace(src[cur]),
                    else => false,
                };
                if (!ok) failed = true;
            },

            pat_op_choice => {
                const fail_off = @as(u16, code[pc]) | (@as(u16, code[pc + 1]) << 8);
                pc += 2;
                if (code[pc] == pat_op_lit) {
                    const s = cm.strings[code[pc + 1]];
                    if (limit - cur < s.len or (s.len > 0 and src[cur] != s[0])) {
                        pc = fail_off;
                        continue;
                    }
                }
                if (sp < bt.len) {
                    bt[sp] = .{
                        .cur = @intCast(cur),
                        .limit = @intCast(limit),
                        .fail_pc = fail_off,
                        .n_acts = @intCast(n_acts),
                    };
                    sp += 1;
                }
            },

            pat_op_commit => {
                const jump_off: usize = @as(u16, code[pc]) | (@as(u16, code[pc + 1]) << 8);
                if (sp > 0) sp -= 1;
                pc = jump_off;
            },

            pat_op_jump => {
                pc = @as(u16, code[pc]) | (@as(u16, code[pc + 1]) << 8);
            },

            pat_op_look => {
                const neg = code[pc] != 0;
                const sub_off = @as(u16, code[pc + 1]) | (@as(u16, code[pc + 2]) << 8);
                pc += 3;
                const so: usize = sub_off;
                const sub_op = code[so];
                const matched = if (sub_op == pat_op_class and code[so + 2] == pat_op_ret)
                    cur < limit and hasBit(cm.masks[code[so + 1]], src[cur])
                else if (sub_op == pat_op_lit and code[so + 2] == pat_op_ret) blk: {
                    const s = cm.strings[code[so + 1]];
                    break :blk limit - cur >= s.len and std.mem.eql(u8, src[cur .. cur + s.len], s);
                } else runPat(src, cur, limit, sub_off, cm, null, null) != null;
                if (matched == neg) failed = true;
            },

            pat_op_mark => {
                marks[code[pc]] = cur;
                pc += 1;
            },

            pat_op_emit => {
                const a = marks[code[pc]];
                var b = marks[code[pc + 1]];
                const kind: TokenKind = @fromBackingInt(@intCast(code[pc + 2]));
                const flags = code[pc + 3];
                pc += 4;
                if ((flags & 1) != 0) {
                    b = trimRightHSpace(src, a, b);
                    if (b <= a) failed = true;
                }
                if (!failed) {
                    if (acts) |ab| {
                        if (n_acts < ab.len) {
                            ab[n_acts] = .{
                                .a = @intCast(a),
                                .b = @intCast(b),
                                .kind = kind,
                            };
                            n_acts += 1;
                        }
                    }
                }
            },

            pat_op_emit_table => {
                const a = marks[code[pc]];
                var b = marks[code[pc + 1]];
                const la = marks[code[pc + 2]];
                var lb = marks[code[pc + 3]];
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
                    var k = cm.tables[t_idx].lookup(src[la..lb]);
                    if (k == .plain) {
                        if ((flags & 2) != 0) {
                            failed = true;
                        } else {
                            k = fb;
                        }
                    }
                    if (!failed) {
                        if (acts) |ab| {
                            if (n_acts < ab.len) {
                                ab[n_acts] = .{ .a = @intCast(a), .b = @intCast(b), .kind = k };
                                n_acts += 1;
                            }
                        }
                    }
                }
            },

            pat_op_embed => {
                const a = marks[code[pc]];
                const b = marks[code[pc + 1]];
                const mode = code[pc + 2];
                const arg1 = code[pc + 3];
                const arg2 = code[pc + 4];
                pc += 5;
                if (acts) |ab| {
                    if (n_acts < ab.len) {
                        ab[n_acts] = .{
                            .a = @intCast(a),
                            .b = @intCast(b),
                            .mode = mode,
                            .arg1 = arg1,
                            .arg2 = arg2,
                            .flags = act_flag_embed,
                        };
                        n_acts += 1;
                    }
                }
            },

            pat_op_balanced => {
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
                var depth: usize = 1;
                var hit_stop = false;
                while (cur < limit and depth > 0) {
                    const ch = src[cur];
                    if (skip_guard) |sg| {
                        if (hasBit(sg, ch)) {
                            if (runPat(src, cur, limit, skip_off, cm, null, null)) |next| {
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
                if (depth == 0) {
                    marks[inner_slot] = cur - 1;
                    marks[outer_slot] = cur;
                } else if (require_close or hit_stop) {
                    failed = true;
                } else {
                    marks[inner_slot] = cur;
                    marks[outer_slot] = cur;
                }
            },

            pat_op_until => {
                const close_str = cm.strings[code[pc]];
                const flags = code[pc + 1];
                pc += 2;
                var after_mask: ?BitMask = null;
                if ((flags & 2) != 0) {
                    after_mask = cm.masks[code[pc]];
                    pc += 1;
                }
                const end_slot = code[pc];
                pc += 1;
                if (findUntil(src, cur, limit, close_str, (flags & 1) != 0, after_mask)) |idx_in| {
                    const idx = if ((flags & 4) != 0) idx_in + close_str.len else idx_in;
                    marks[end_slot] = idx;
                    cur = idx;
                } else {
                    marks[end_slot] = limit;
                    cur = limit;
                }
            },

            pat_op_scan_fence_close => {
                const cap_start = marks[code[pc]];
                const cap_end = marks[code[pc + 1]];
                const max_lead: usize = code[pc + 2];
                const body_end_slot = code[pc + 3];
                const close_end_slot = code[pc + 4];
                pc += 5;
                const cap_len = cap_end - cap_start;
                const cap_ch = src[cap_start];
                var pos = cur;
                var body_end = limit;
                var close_end = limit;
                while (pos < limit) {
                    const le = findNL(src, pos, limit);
                    var j = pos;
                    while (j < le and j < pos + max_lead and src[j] == ' ') j += 1;
                    var cnt: usize = 0;
                    while (j + cnt < le and src[j + cnt] == cap_ch) cnt += 1;
                    if (cnt >= cap_len) {
                        var rest = j + cnt;
                        while (rest < le and (src[rest] == ' ' or src[rest] == '\t' or src[rest] == '\r')) rest += 1;
                        if (rest == le) {
                            body_end = pos;
                            close_end = le;
                            break;
                        }
                    }
                    if (le == limit) break;
                    pos = le + 1;
                }
                marks[body_end_slot] = body_end;
                marks[close_end_slot] = close_end;
                cur = close_end;
            },

            pat_op_scan_delim_close => {
                const cap_start = marks[code[pc]];
                const cap_end = marks[code[pc + 1]];
                const pre_idx = code[pc + 2];
                const post_b = code[pc + 3];
                const flags = code[pc + 4];
                const body_end_slot = code[pc + 5];
                const close_end_slot = code[pc + 6];
                pc += 7;
                const cap_str = src[cap_start..cap_end];
                const cap_len = cap_end - cap_start;
                if ((flags & 1) != 0) {
                    const le = findNL(src, cur, limit);
                    if (std.mem.indexOf(u8, src[cur..le], cap_str)) |idx| {
                        const end = cur + idx + cap_len;
                        marks[body_end_slot] = end;
                        marks[close_end_slot] = end;
                        cur = end;
                    } else if (cur < le) {
                        marks[body_end_slot] = le;
                        marks[close_end_slot] = le;
                        cur = le;
                    } else {
                        marks[body_end_slot] = cap_start;
                        marks[close_end_slot] = cur;
                    }
                    continue;
                }
                const pre_str = cm.strings[pre_idx];
                const pre_len = pre_str.len;
                const need_post: usize = if (post_b != 0) 1 else 0;
                var body_end = limit;
                var close_end = limit;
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
                        body_end = pos + rel;
                        close_end = q_pos + cap_len + need_post;
                        break;
                    }
                    pos += rel + 1;
                }
                marks[body_end_slot] = body_end;
                marks[close_end_slot] = close_end;
                cur = close_end;
            },

            pat_op_scan_line_close => {
                const cap_start = marks[code[pc]];
                const cap_end = marks[code[pc + 1]];
                const flags = code[pc + 2];
                const body_end_slot = code[pc + 3];
                const close_end_slot = code[pc + 4];
                pc += 5;
                const cap_str = src[cap_start..cap_end];
                const cap_len = cap_end - cap_start;
                const strip_space = (flags & 1) != 0;
                const strip_tab = (flags & 2) != 0;
                const allow_trail = (flags & 4) != 0;
                var body_end = limit;
                var close_end = limit;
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
                                body_end = pos;
                                close_end = if (after == content_end) le else after;
                                break;
                            }
                        }
                    } else if (content_end - j == cap_len and std.mem.eql(u8, src[j..content_end], cap_str)) {
                        body_end = pos;
                        close_end = le;
                        break;
                    }
                    if (le == limit) break;
                    pos = le + 1;
                }
                marks[body_end_slot] = body_end;
                marks[close_end_slot] = close_end;
                cur = close_end;
            },

            pat_op_scan_indent_block => {
                const block_start = marks[code[pc]];
                const id_a = code[pc + 1];
                const id_b = code[pc + 2];
                const prefix_b = code[pc + 3];
                const start_slot = code[pc + 4];
                const end_slot = code[pc + 5];
                pc += 6;
                var hdr_end = cur;
                if (hdr_end > 0 and src[hdr_end - 1] == '\n') hdr_end -= 1;
                var hdr_start = hdr_end;
                while (hdr_start > 0 and src[hdr_start - 1] != '\n') hdr_start -= 1;
                var parent_indent: usize = 0;
                while (hdr_start + parent_indent < hdr_end and src[hdr_start + parent_indent] == ' ') {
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
                    const cap_start = marks[id_a];
                    const cap_end = marks[id_b];
                    if (cap_end == cap_start + 1 and src[cap_start] >= '1' and src[cap_start] <= '9') {
                        min_indent = parent_indent + (src[cap_start] - '0');
                    }
                }
                var first_start: ?usize = null;
                var last_content_end = cur;
                var pos = cur;
                while (pos < limit) {
                    const le = findNL(src, pos, limit);
                    var indent: usize = 0;
                    while (pos + indent < le and src[pos + indent] == ' ') indent += 1;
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
                if (first_start) |fs| {
                    marks[start_slot] = fs;
                    marks[end_slot] = last_content_end;
                    cur = last_content_end;
                } else {
                    marks[start_slot] = cur;
                    marks[end_slot] = cur;
                }
            },

            pat_op_set_limit => {
                const max_bytes: usize = @as(u16, code[pc]) | (@as(u16, code[pc + 1]) << 8);
                pc += 2;
                if (cur + max_bytes < limit) limit = cur + max_bytes;
            },

            pat_op_std_num => {
                if (cur >= limit or (!cursor.isDigit(src[cur]) and (src[cur] != '.' or cur + 1 >= limit or !cursor.isDigit(src[cur + 1])))) {
                    failed = true;
                } else {
                    cur = @min(cursor.scanNumber(src, cur), limit);
                }
            },

            pat_op_scan_escape => {
                if (cur >= limit) {
                    failed = true;
                } else {
                    cur = @min(cursor.scanEscape(src, cur), limit);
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
        }
    }
}
