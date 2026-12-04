const cursor = @import("../cursor.zig");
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

inline fn tryRuleChain(
    src: []const u8,
    pos: usize,
    line_start: bool,
    chain: []const u8,
    cm: *const CompiledVM,
    e: *Emitter,
) ?ExecResult {
    for (chain) |r_idx| {
        if (exec.execRule(src, pos, line_start, r_idx, cm, e)) |res| return res;
    }
    return null;
}

pub fn scanVM(src: []const u8, cm: *const CompiledVM, e: *Emitter) void {
    scanVMMode(src, cm, cm.start_mode, e);
}

pub fn scanVMMode(src: []const u8, cm: *const CompiledVM, start_mode: u8, e: *Emitter) void {
    const n = src.len;
    if (n == 0) return;
    var stack: [64]u8 = undefined;
    var sp: usize = 0;
    var mode: u8 = start_mode;
    var m = &cm.modes[mode];
    var i: usize = 0;
    var line_start = true;

    while (i < n) {
        const b = src[i];
        const act = m.action[b];

        switch (act) {
            fmt.act_skip_ws => {
                i += 1;
                while (i < n and src[i] <= ' ' and (src[i] == ' ' or src[i] == '\t' or src[i] == '\r')) i += 1;
                continue;
            },

            fmt.act_skip_ws_nl => {
                if (b == '\n') line_start = true;
                i += 1;
                while (i < n) {
                    const c = src[i];
                    if (c > ' ') break;
                    if (c == ' ' or c == '\t' or c == '\r') {
                        i += 1;
                    } else if (c == '\n') {
                        line_start = true;
                        i += 1;
                    } else {
                        break;
                    }
                }
                continue;
            },

            fmt.act_default_run => {
                const start = i;
                i += 1;
                while (i < n and m.action[src[i]] == fmt.act_default_run) i += 1;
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
                    if (tryRuleChain(src, i, line_start, cm.chainAt(m, cm.guardChainByte(m, b)), cm, e)) |res| {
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
                    if (tryRuleChain(src, i, line_start, cm.chainAt(m, lg.chain_idx), cm, e)) |res| {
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
            exec.execRule(src, i, line_start, act - fmt.act_direct_base, cm, e)
        else
            tryRuleChain(src, i, line_start, cm.chainAt(m, act - fmt.act_chain_base), cm, e);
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
