const std = @import("std");
const cursor = @import("../cursor.zig");
const engine = @import("../engine.zig");
const exec = @import("exec.zig");
const fmt = @import("format.zig");
const pat = @import("pat.zig");
const quoted = @import("quoted.zig");

const CompiledVM = fmt.CompiledVM;
const Emitter = fmt.Emitter;
const ExecResult = fmt.ExecResult;
const TokenKind = fmt.TokenKind;
const VMTrans = fmt.VMTrans;
const hasBit = fmt.hasBit;

inline fn applyTrans(mode: u8, stack: *[64]u8, sp: *usize, tr: VMTrans) u8 {
    return switch (tr.op) {
        fmt.tr_set => tr.mode,
        fmt.tr_push => blk: {
            if (sp.* < 64) {
                stack[sp.*] = if (tr.ret_mode == 0xff) mode else tr.ret_mode;
                sp.* += 1;
            }
            break :blk tr.mode;
        },
        fmt.tr_pop => blk: {
            if (sp.* > 0) {
                sp.* -= 1;
                break :blk stack[sp.*];
            }
            break :blk tr.mode;
        },
        fmt.tr_reset => blk: {
            sp.* = 0;
            break :blk tr.mode;
        },
        else => mode,
    };
}

inline fn stepMode(mode: *u8, stack: *[64]u8, sp: *usize, tr: VMTrans, cm: *const CompiledVM, m: **const fmt.CompiledMode) void {
    if (tr.op != fmt.tr_stay) {
        mode.* = applyTrans(mode.*, stack, sp, tr);
        m.* = &cm.modes[mode.*];
    }
}

pub fn buildPostFrame(
    mode: u8,
    stack_in: []const u8,
    tr: VMTrans,
    close: engine.CloseCond,
) ?engine.EmbedFrame {
    var stack: [64]u8 = undefined;
    var sp: usize = @min(stack_in.len, 64);
    if (sp > 0) @memcpy(stack[0..sp], stack_in[0..sp]);
    const next_mode = applyTrans(mode, &stack, &sp, tr);
    if (sp > engine.max_frame_stack) return null;
    var frame: engine.EmbedFrame = .{
        .outer_mode = next_mode,
        .outer_sp = @intCast(sp),
        .close = close,
    };
    if (sp > 0) @memcpy(frame.outer_stack[0..sp], stack[0..sp]);
    return frame;
}

pub fn dispatchEmbed(
    src: []const u8,
    a: usize,
    b: usize,
    tag: u8,
    idx: u8,
    lang: []const u8,
    fallback: TokenKind,
    frame: ?engine.EmbedFrame,
    resumed: bool,
    cm: *const CompiledVM,
    e: *Emitter,
) void {
    switch (tag) {
        1 => {
            const gr = if (idx < cm.embeds.len) cm.embeds[idx]() else null;
            e.embedGrammarOpt(src, a, b, gr, fallback, resumed, frame);
        },
        2 => {
            e.embedGrammarOpt(src, a, b, e.lookup(lang), fallback, resumed, frame);
        },
        3 => {
            const Ctx = struct { vm: *const CompiledVM, start_mode: u8 };
            e.embedOpt(
                src,
                a,
                b,
                fallback,
                resumed,
                frame,
                Ctx{ .vm = cm, .start_mode = idx },
                struct {
                    fn run(ctx: Ctx, sub: []const u8, child: *Emitter) void {
                        scanVMMode(sub, ctx.vm, ctx.start_mode, child);
                    }
                }.run,
            );
        },
        else => {},
    }
}

inline fn tryRuleChain(
    comptime has_cp: bool,
    src: []const u8,
    pos: usize,
    line_start: bool,
    chain: []const u8,
    outer_mode: u8,
    outer_stack: []const u8,
    cm: *const CompiledVM,
    e: *Emitter,
) ?ExecResult {
    for (chain) |r_idx| {
        if (exec.execRule(has_cp, src, pos, line_start, r_idx, outer_mode, outer_stack, cm, e)) |res| return res;
        if (e.stopped()) return null;
    }
    return null;
}

inline fn scanRangeDispatch(
    src: []const u8,
    start_pos: usize,
    cm: *const CompiledVM,
    start_mode: u8,
    init_mode: u8,
    init_stack: []const u8,
    init_line_start: bool,
    emit_cp_at_start: bool,
    e: *Emitter,
) void {
    if (e.checkpointsActive()) {
        scanVMRange(true, src, start_pos, cm, start_mode, init_mode, init_stack, init_line_start, emit_cp_at_start, e);
    } else {
        scanVMRange(false, src, start_pos, cm, start_mode, init_mode, init_stack, init_line_start, false, e);
    }
}

pub fn scanVMMode(src: []const u8, cm: *const CompiledVM, start_mode: u8, e: *Emitter) void {
    if (src.len == 0) return;
    if (e.takeResume()) |res| {
        if (res.frame_idx < res.cp.embed_len) {
            resumeEmbedded(src, cm, start_mode, res.cp, res.frame_idx, e);
            return;
        }
        const raw_mode = res.cp.leafMode(start_mode);
        const safe_mode = if (raw_mode < cm.modes.len) raw_mode else start_mode;
        scanRangeDispatch(src, 0, cm, start_mode, safe_mode, res.cp.leafStack(), true, false, e);
        return;
    }
    scanRangeDispatch(src, 0, cm, start_mode, start_mode, &.{}, true, e.embedAtLineStart(), e);
}

fn resumeEmbedded(
    src: []const u8,
    cm: *const CompiledVM,
    start_mode: u8,
    cp: engine.Checkpoint,
    frame_idx: u8,
    e: *Emitter,
) void {
    const n = src.len;
    const frame = cp.embeds[frame_idx];
    var body_end: usize = n;
    var close_start: usize = n;
    var close_end: usize = n;
    var close_kind: TokenKind = .plain;

    switch (frame.close.tag) {
        1 => {
            if (@as(usize, frame.close.a) + 1 >= cm.str_offs.len) {
                scanRangeDispatch(src, 0, cm, start_mode, start_mode, &.{}, true, false, e);
                return;
            }
            const close_s = cm.str(frame.close.a);
            const after_mask: ?fmt.BitMask = if (frame.close.b != fmt.no_mask and frame.close.b < cm.masks.len)
                cm.masks[frame.close.b]
            else
                null;
            const fold = (frame.close.flags & 1) != 0;
            const at_zero = close_s.len > 1 and close_s[0] == '\n' and
                pat.findUntil(src, 0, @min(n, close_s.len), close_s[1..], fold, after_mask) == 0;
            if (at_zero) {
                body_end = 0;
                close_start = 0;
                close_end = 0;
            } else if (pat.findUntil(src, 0, n, close_s, fold, after_mask)) |idx| {
                body_end = idx;
                close_start = idx;
                close_end = idx;
            }
        },
        2 => {
            const r = if ((frame.close.flags & fmt.plc_fence_repeat) != 0)
                pat.scanFenceClose(src, 0, n, frame.close.a, frame.close.b, frame.close.max_lead)
            else
                pat.scanLineClose(src, 0, n, frame.close.delim[0..frame.close.delim_len], frame.close.flags, 0);
            body_end = r[0];
            close_start = r[0];
            close_end = r[1];
            close_kind = frame.close.close_kind;
        },
        else => {},
    }

    if (body_end > 0) {
        e.setResume(cp, frame_idx + 1);
        const tgt = frame.target;
        dispatchEmbed(src, 0, body_end, tgt.tag, tgt.idx, tgt.lang[0..tgt.lang_len], tgt.fallback, frame, true, cm, e);
    }

    if (e.stopped()) return;

    if (close_end > close_start and close_kind != .plain) {
        e.emitVM(close_start, close_end, close_kind);
    }

    if (close_end < n) {
        const outer_mode = if (frame.outer_mode < cm.modes.len) frame.outer_mode else start_mode;
        const line_start = close_end == 0 or src[close_end - 1] == '\n';
        scanRangeDispatch(
            src,
            close_end,
            cm,
            start_mode,
            outer_mode,
            frame.outer_stack[0..frame.outer_sp],
            line_start,
            close_end > 0,
            e,
        );
    }
}

fn scanVMRange(
    comptime has_cp: bool,
    src: []const u8,
    start_pos: usize,
    cm: *const CompiledVM,
    start_mode: u8,
    init_mode: u8,
    init_stack: []const u8,
    init_line_start: bool,
    emit_cp_at_start: bool,
    e: *Emitter,
) void {
    const n = src.len;
    if (start_pos >= n) return;
    var stack: [64]u8 = undefined;
    var sp: usize = @min(init_stack.len, 64);
    for (init_stack[0..sp], 0..) |m_id, idx| {
        stack[idx] = if (m_id < cm.modes.len) m_id else start_mode;
    }
    var mode: u8 = init_mode;
    var m = &cm.modes[mode];
    var i: usize = start_pos;
    var line_start = init_line_start;
    var last_cp: if (has_cp) usize else void = if (has_cp) (if (emit_cp_at_start) std.math.maxInt(usize) else start_pos) else {};

    while (i < n and !e.stopped()) {
        if (has_cp) {
            if (i != last_cp and line_start and ((i == 0 and emit_cp_at_start) or (i > 0 and src[i - 1] == '\n'))) {
                last_cp = i;
                if (!e.emitCheckpoint(i, start_mode, mode, stack[0..sp])) break;
            }
        }
        const b = src[i];
        const act = m.act(b);

        switch (act) {
            fmt.act_skip_ws => {
                i += 1;
                while (i < n and (src[i] == ' ' or src[i] == '\t' or src[i] == '\r')) i += 1;
                continue;
            },

            fmt.act_skip_ws_nl => {
                if (b == '\n') {
                    line_start = true;
                    i += 1;
                    if (has_cp) continue;
                } else {
                    i += 1;
                }
                while (i < n) {
                    const c = src[i];
                    if (c == ' ' or c == '\t' or c == '\r') {
                        i += 1;
                    } else if (c == '\n') {
                        line_start = true;
                        i += 1;
                        if (has_cp) break;
                    } else {
                        break;
                    }
                }
                continue;
            },

            fmt.act_default_run => {
                const start = i;
                i += 1;
                if (!has_cp or m.action['\n'] != fmt.act_default_run) {
                    switch (m.default_stop_cnt) {
                        0 => i = n,
                        1 => i = std.mem.indexOfScalarPos(u8, src, i, m.default_stops[0]) orelse n,
                        2 => i = if (cursor.findByte2(src[i..], m.default_stops[0], m.default_stops[1])) |p| i + p else n,
                        3 => i = if (cursor.findByte3(src[i..], m.default_stops[0], m.default_stops[1], m.default_stops[2])) |p| i + p else n,
                        else => while (i < n and m.act(src[i]) == fmt.act_default_run) {
                            i += 1;
                        },
                    }
                } else if (b != '\n') {
                    while (i < n and m.act(src[i]) == fmt.act_default_run) {
                        const c = src[i];
                        i += 1;
                        if (c == '\n') break;
                    }
                }
                if (m.default_kind != .plain) e.emitVM(start, i, m.default_kind);
                line_start = src[i - 1] == '\n';
                stepMode(&mode, &stack, &sp, m.default_tr, cm, &m);
                continue;
            },

            fmt.act_newline => {
                i += 1;
                line_start = true;
                stepMode(&mode, &stack, &sp, m.newline_tr, cm, &m);
                continue;
            },

            fmt.act_pop_reconsume => {
                mode = if (m.default_tr.op != fmt.tr_set_reconsume and sp > 0) blk: {
                    sp -= 1;
                    break :blk stack[sp];
                } else m.default_tr.mode;
                m = &cm.modes[mode];
                continue;
            },

            fmt.act_ident => {
                const res = exec.execWord(true, src, i, &cm.words[m.fast_ident_idx], cm, e);
                i = res.end;
                line_start = false;
                stepMode(&mode, &stack, &sp, res.tr, cm, &m);
                continue;
            },

            fmt.act_emit_single_base...fmt.act_emit_trans_base - 1 => {
                const start = i;
                i += 1;
                while (i < n and m.act(src[i]) == act) i += 1;
                e.emitVM(start, i, @fromBackingInt(@intCast(act - fmt.act_emit_single_base)));
                line_start = false;
                continue;
            },

            fmt.act_emit_trans_base...fmt.act_guard_base - 1 => {
                const sl_ent = cm.fast_single_pool[@as(usize, m.fast_single_off) + (act - fmt.act_emit_trans_base)];
                if (sl_ent.emit != .plain) e.emitVM(i, i + 1, sl_ent.emit);
                i += 1;
                line_start = false;
                stepMode(&mode, &stack, &sp, sl_ent.trans, cm, &m);
                continue;
            },

            fmt.act_guard_base...fmt.act_direct_base - 1 => {
                const g = cm.guard_pool[@as(usize, m.guards_off) + (act - fmt.act_guard_base)];
                const try_chain = ((g.flags & fmt.guard_flag_line_start) != 0 and line_start) or
                    (g.mask_idx != fmt.no_off and i + 1 < n and hasBit(cm.guard_masks[g.mask_idx], src[i + 1]));
                if (try_chain) {
                    if (tryRuleChain(has_cp, src, i, line_start, cm.chainAt(m, g.chain_idx), mode, stack[0..sp], cm, e)) |res| {
                        if (res.end > i) {
                            i = res.end;
                            line_start = src[res.end - 1] == '\n';
                        }
                        stepMode(&mode, &stack, &sp, res.tr, cm, &m);
                        continue;
                    }
                    if (e.stopped()) break;
                }
                if (g.fallback_emit == fmt.guard_fallback_ident) {
                    const res = exec.execWord(true, src, i, &cm.words[m.fast_ident_idx], cm, e);
                    i = res.end;
                    line_start = false;
                    stepMode(&mode, &stack, &sp, res.tr, cm, &m);
                } else {
                    const emit: TokenKind = @fromBackingInt(@intCast(g.fallback_emit));
                    if (emit != .plain) e.emitVM(i, i + 1, emit);
                    i += 1;
                    line_start = false;
                    stepMode(&mode, &stack, &sp, g.fallback_trans, cm, &m);
                }
                continue;
            },

            else => {},
        }

        if (act < fmt.act_chain_base) {
            const ref = cm.rule_refs[act - fmt.act_direct_base];
            if (ref.op == fmt.op_quoted) {
                const qr = &cm.quoted[ref.sub];
                if ((qr.hdr & (fmt.hdr_at_line_start | fmt.hdr_prev_mask)) == 0 and
                    (qr.flags & (fmt.qf_triple | fmt.qf_has_prefix)) == 0 and
                    (qr.flags & fmt.qf_esc_mask) != fmt.qesc_doubled)
                {
                    const end = quoted.scanSimpleQuoted(src, i, i + 1, qr, e);
                    i = end;
                    line_start = false;
                    stepMode(&mode, &stack, &sp, qr.trans, cm, &m);
                    continue;
                }
            } else if (ref.op == fmt.op_number) {
                const nr = &cm.nums[ref.sub];
                if ((nr.hdr & (fmt.hdr_at_line_start | fmt.hdr_prev_mask)) == 0 and
                    (nr.flags & (fmt.nf_dot_leading | fmt.nf_has_suffix)) == 0)
                {
                    const end = cursor.scanNumber(src, i);
                    e.emitVM(i, end, .number);
                    i = end;
                    line_start = false;
                    stepMode(&mode, &stack, &sp, nr.trans, cm, &m);
                    continue;
                }
            }
        }

        const res_opt = if (act < fmt.act_chain_base)
            exec.execRule(has_cp, src, i, line_start, act - fmt.act_direct_base, mode, stack[0..sp], cm, e)
        else
            tryRuleChain(has_cp, src, i, line_start, cm.chainAt(m, act - fmt.act_chain_base), mode, stack[0..sp], cm, e);
        if (e.stopped()) break;
        if (res_opt) |res| {
            if (res.end > i) {
                i = res.end;
                line_start = src[res.end - 1] == '\n';
            }
            stepMode(&mode, &stack, &sp, res.tr, cm, &m);
            continue;
        }

        if (m.default_tr.op == fmt.tr_pop_reconsume or m.default_tr.op == fmt.tr_set_reconsume) {
            mode = if (m.default_tr.op != fmt.tr_set_reconsume and sp > 0) blk: {
                sp -= 1;
                break :blk stack[sp];
            } else m.default_tr.mode;
            m = &cm.modes[mode];
            continue;
        }

        if (b == '\n') {
            if (m.default_kind != .plain) e.emitVM(i, i + 1, m.default_kind);
            i += 1;
            line_start = true;
            stepMode(&mode, &stack, &sp, m.newline_tr, cm, &m);
            continue;
        }

        const next = if (b >= 0x80) fmt.skipUTF8Char(src, i) else i + 1;
        if (m.default_kind != .plain) e.emitVM(i, next, m.default_kind);
        i = next;
        line_start = false;
        stepMode(&mode, &stack, &sp, m.default_tr, cm, &m);
    }
}
