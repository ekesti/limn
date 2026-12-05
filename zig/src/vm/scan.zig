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

inline fn applyReconsume(stack: *[64]u8, sp: *usize, tr: VMTrans) u8 {
    if (tr.op != fmt.tr_set_reconsume and sp.* > 0) {
        sp.* -= 1;
        return stack[sp.*];
    }
    return tr.mode;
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

inline fn tryRuleChain(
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
        if (exec.execRule(src, pos, line_start, r_idx, outer_mode, outer_stack, cm, e)) |res| return res;
    }
    return null;
}

pub fn scanVM(src: []const u8, cm: *const CompiledVM, e: *Emitter) void {
    scanVMMode(src, cm, cm.start_mode, e);
}

pub fn scanVMMode(src: []const u8, cm: *const CompiledVM, start_mode: u8, e: *Emitter) void {
    if (src.len == 0) return;
    if (e.takeResume()) |res| {
        if (res.frame_idx < res.cp.embed_len) {
            resumeEmbedded(src, cm, res.cp, res.frame_idx, e);
            return;
        }
        const raw_mode = res.cp.leafMode(start_mode);
        const safe_mode = if (raw_mode < cm.modes.len) raw_mode else start_mode;
        scanVMRange(src, 0, cm, start_mode, safe_mode, res.cp.leafStack(), true, false, e);
        return;
    }
    scanVMRange(src, 0, cm, start_mode, start_mode, &.{}, true, false, e);
}

fn resumeEmbedded(
    src: []const u8,
    cm: *const CompiledVM,
    cp: engine.Checkpoint,
    frame_idx: u8,
    e: *Emitter,
) void {
    const n = src.len;
    const frame = cp.embeds[frame_idx];
    var body_end: usize = n;
    var close_end: usize = n;
    var close_kind: fmt.TokenKind = .plain;

    switch (frame.close.tag) {
        1 => {
            if (@as(usize, frame.close.a) + 1 >= cm.str_offs.len) {
                scanVMRange(src, 0, cm, cm.start_mode, cm.start_mode, &.{}, true, false, e);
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
            body_end = if (at_zero)
                0
            else
                pat.findUntil(src, 0, n, close_s, fold, after_mask) orelse n;
            close_end = body_end;
        },
        2 => {
            const r = pat.scanFenceClose(src, 0, n, frame.close.a, frame.close.b, frame.close.c);
            body_end = r[0];
            close_end = r[1];
            close_kind = frame.close.close_kind;
        },
        3 => {
            const r = pat.scanLineClose(src, 0, n, frame.close.delim[0..frame.close.delim_len], frame.close.flags);
            body_end = r[0];
            close_end = r[1];
            close_kind = frame.close.close_kind;
        },
        else => {},
    }

    if (body_end > 0) {
        e.setResume(cp, frame_idx + 1);
        switch (frame.target.tag) {
            1 => {
                const gr = if (frame.target.idx < cm.embeds.len) cm.embeds[frame.target.idx]() else null;
                e.embedGrammarOpt(src, 0, body_end, gr, frame.target.fallback, true, frame);
            },
            2 => {
                const lang = frame.target.lang[0..frame.target.lang_len];
                e.embedGrammarOpt(src, 0, body_end, e.lookup(lang), frame.target.fallback, true, frame);
            },
            3 => {
                const Ctx = struct { vm: *const CompiledVM, start_mode: u8 };
                e.embedOpt(
                    src,
                    0,
                    body_end,
                    frame.target.fallback,
                    true,
                    frame,
                    Ctx{ .vm = cm, .start_mode = frame.target.idx },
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

    if (e.stopped()) return;

    if (close_end > body_end and close_kind != .plain) {
        e.emit(body_end, close_end, close_kind);
    }

    if (close_end < n) {
        const outer_mode = if (frame.outer_mode < cm.modes.len) frame.outer_mode else cm.start_mode;
        const line_start = close_end == 0 or src[close_end - 1] == '\n';
        scanVMRange(
            src,
            close_end,
            cm,
            cm.start_mode,
            outer_mode,
            frame.outer_stack[0..frame.outer_sp],
            line_start,
            close_end > 0,
            e,
        );
    }
}

fn scanVMRange(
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
    const has_cp = e.checkpointsActive();
    var last_cp: usize = if (emit_cp_at_start) std.math.maxInt(usize) else start_pos;

    while (i < n and !e.stopped()) {
        if (has_cp and i != last_cp and i > 0 and src[i - 1] == '\n' and line_start) {
            last_cp = i;
            if (!e.emitCheckpoint(i, start_mode, mode, stack[0..sp])) break;
        }
        const b = src[i];
        const act = m.action[b];

        switch (act) {
            fmt.act_skip_ws => {
                i += 1;
                while (i < n and src[i] <= ' ' and (src[i] == ' ' or src[i] == '\t' or src[i] == '\r')) i += 1;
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
                    if (c > ' ') break;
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
                if (has_cp) {
                    if (b != '\n') {
                        while (i < n and m.action[src[i]] == fmt.act_default_run) {
                            const c = src[i];
                            i += 1;
                            if (c == '\n') break;
                        }
                    }
                } else {
                    while (i < n and m.action[src[i]] == fmt.act_default_run) i += 1;
                }
                if (m.default_kind != .plain) e.emit(start, i, m.default_kind);
                line_start = src[i - 1] == '\n';
                if (m.default_tr.op != fmt.tr_stay) {
                    mode = applyTrans(mode, &stack, &sp, m.default_tr);
                    m = &cm.modes[mode];
                }
                continue;
            },

            fmt.act_newline => {
                i += 1;
                line_start = true;
                if (m.newline_tr.op != fmt.tr_stay) {
                    mode = applyTrans(mode, &stack, &sp, m.newline_tr);
                    m = &cm.modes[mode];
                }
                continue;
            },

            fmt.act_pop_reconsume => {
                mode = applyReconsume(&stack, &sp, m.default_tr);
                m = &cm.modes[mode];
                continue;
            },

            fmt.act_ident_simple => {
                const wr = &cm.words[m.fast_ident_idx];
                const cont = cm.masks[wr.cont_mask];
                var end = i + 1;
                while (end < n and hasBit(cont, src[end])) end += 1;
                if (wr.table_idx != fmt.no_table) {
                    const w = src[i..end];
                    const k = cm.tableLookup(wr.table_idx, w);
                    if (k != .plain) {
                        e.emit(i, end, k);
                        i = end;
                        line_start = false;
                        if (wr.word_trans.len > 0 and hasBit(wr.wt_first_mask, fmt.wtTag(b, src[end - 1], w.len, wr.word_trans_fold))) {
                            if (fmt.lookupWordTrans(cm, w, wr.word_trans, wr.word_trans_fold)) |wt| {
                                mode = applyTrans(mode, &stack, &sp, wt.trans);
                                m = &cm.modes[mode];
                            }
                        }
                        continue;
                    }
                }
                if ((wr.flags & fmt.wf_call_paren) != 0) {
                    const p = fmt.skipHSpace(src, end);
                    if (p < n and src[p] == '(') e.emit(i, end, .func);
                }
                i = end;
                line_start = false;
                continue;
            },

            fmt.act_ident_guard, fmt.act_ident_fast => {
                if (act == fmt.act_ident_guard and i + 1 < n and hasBit(cm.masks[m.ident_guard_mask], src[i + 1])) {
                    if (tryRuleChain(src, i, line_start, cm.chainAt(m, cm.guardChainByte(m, b)), mode, stack[0..sp], cm, e)) |res| {
                        if (res.end > i) {
                            i = res.end;
                            line_start = src[res.end - 1] == '\n';
                        }
                        if (res.tr.op != fmt.tr_stay) {
                            mode = applyTrans(mode, &stack, &sp, res.tr);
                            m = &cm.modes[mode];
                        }
                        continue;
                    }
                }
                if (exec.execWord(src, i, &cm.words[m.fast_ident_idx], cm, e)) |res| {
                    i = res.end;
                    line_start = false;
                    if (res.tr.op != fmt.tr_stay) {
                        mode = applyTrans(mode, &stack, &sp, res.tr);
                        m = &cm.modes[mode];
                    }
                }
                continue;
            },

            fmt.act_number_fast => {
                var end = cursor.scanNumber(src, i);
                if (m.num_suffix_mask != fmt.no_mask and end < n and hasBit(cm.masks[m.num_suffix_mask], src[end])) {
                    if (pat.execPatMatchEnd(src, end, cm, m.num_suffix_pat)) |pat_end| {
                        end = pat_end;
                    }
                }
                e.emit(i, end, .number);
                i = end;
                line_start = false;
                if (m.num_trans.op != fmt.tr_stay) {
                    mode = applyTrans(mode, &stack, &sp, m.num_trans);
                    m = &cm.modes[mode];
                }
                continue;
            },

            fmt.act_quoted_fast0, fmt.act_quoted_fast1 => {
                const fq = &cm.quoted[m.fast_quoted_idx[act - fmt.act_quoted_fast0]];
                i = quoted.scanFastQuoted(src, i, fq, e);
                line_start = false;
                if (fq.trans.op != fmt.tr_stay) {
                    mode = applyTrans(mode, &stack, &sp, fq.trans);
                    m = &cm.modes[mode];
                }
                continue;
            },

            fmt.act_lit_guard => {
                const lg = cm.lit_guard_pool[@as(usize, m.lit_guards_off) + cm.guardChainByte(m, b)];
                if (i + 1 < n and hasBit(cm.masks[lg.mask_idx], src[i + 1])) {
                    if (tryRuleChain(src, i, line_start, cm.chainAt(m, lg.chain_idx), mode, stack[0..sp], cm, e)) |res| {
                        if (res.end > i) {
                            i = res.end;
                            line_start = src[res.end - 1] == '\n';
                        }
                        if (res.tr.op != fmt.tr_stay) {
                            mode = applyTrans(mode, &stack, &sp, res.tr);
                            m = &cm.modes[mode];
                        }
                        continue;
                    }
                }
                if (lg.emit != .plain) e.emit(i, i + 1, lg.emit);
                i += 1;
                line_start = false;
                if (lg.trans.op != fmt.tr_stay) {
                    mode = applyTrans(mode, &stack, &sp, lg.trans);
                    m = &cm.modes[mode];
                }
                continue;
            },

            fmt.act_emit_single_base...fmt.act_emit_trans_base - 1 => {
                const start = i;
                i += 1;
                while (i < n and m.action[src[i]] == act) i += 1;
                e.emit(start, i, @fromBackingInt(@intCast(act - fmt.act_emit_single_base)));
                line_start = false;
                continue;
            },

            fmt.act_emit_trans_base...fmt.act_direct_base - 1 => {
                const sl = cm.fast_single_pool[@as(usize, m.fast_single_off) + (act - fmt.act_emit_trans_base)];
                if (sl.emit != .plain) e.emit(i, i + 1, sl.emit);
                i += 1;
                line_start = false;
                if (sl.trans.op != fmt.tr_stay) {
                    mode = applyTrans(mode, &stack, &sp, sl.trans);
                    m = &cm.modes[mode];
                }
                continue;
            },

            else => {},
        }

        const res_opt = if (act < fmt.act_chain_base)
            exec.execRule(src, i, line_start, act - fmt.act_direct_base, mode, stack[0..sp], cm, e)
        else
            tryRuleChain(src, i, line_start, cm.chainAt(m, act - fmt.act_chain_base), mode, stack[0..sp], cm, e);
        if (res_opt) |res| {
            if (res.end > i) {
                i = res.end;
                line_start = src[res.end - 1] == '\n';
            }
            if (res.tr.op != fmt.tr_stay) {
                mode = applyTrans(mode, &stack, &sp, res.tr);
                m = &cm.modes[mode];
            }
            continue;
        }

        if (m.default_tr.op == fmt.tr_pop_reconsume or m.default_tr.op == fmt.tr_set_reconsume) {
            mode = applyReconsume(&stack, &sp, m.default_tr);
            m = &cm.modes[mode];
            continue;
        }

        if (b == '\n') {
            if (m.default_kind != .plain) e.emit(i, i + 1, m.default_kind);
            i += 1;
            line_start = true;
            if (m.newline_tr.op != fmt.tr_stay) {
                mode = applyTrans(mode, &stack, &sp, m.newline_tr);
                m = &cm.modes[mode];
            }
            continue;
        }

        const next = if (b >= 0x80) fmt.skipUTF8Char(src, i) else i + 1;
        if (m.default_kind != .plain) e.emit(i, next, m.default_kind);
        i = next;
        line_start = false;
        if (m.default_tr.op != fmt.tr_stay) {
            mode = applyTrans(mode, &stack, &sp, m.default_tr);
            m = &cm.modes[mode];
        }
    }
}
