const cursor = @import("../cursor.zig");
const exec = @import("exec.zig");
const fmt = @import("format.zig");
const pat = @import("pat.zig");
const quoted = @import("quoted.zig");

const execPatMatchEnd = pat.execPatMatchEnd;
const execRule = exec.execRule;
const execWord = exec.execWord;
const quote_class = quoted.quote_class;
const scanRawQuoted = quoted.scanRawQuoted;
const scanQuotedBackslash = quoted.scanQuotedBackslash;
const CompiledVM = fmt.CompiledVM;
const Emitter = fmt.Emitter;
const VMTrans = fmt.VMTrans;
const act_chain_base = fmt.act_chain_base;
const act_default_run = fmt.act_default_run;
const act_direct_base = fmt.act_direct_base;
const act_emit_single_base = fmt.act_emit_single_base;
const act_emit_trans_base = fmt.act_emit_trans_base;
const act_ident_fast = fmt.act_ident_fast;
const act_ident_guard = fmt.act_ident_guard;
const act_ident_simple = fmt.act_ident_simple;
const act_lit_guard = fmt.act_lit_guard;
const act_newline = fmt.act_newline;
const act_number_fast = fmt.act_number_fast;
const act_pop_reconsume = fmt.act_pop_reconsume;
const act_quoted_fast0 = fmt.act_quoted_fast0;
const act_quoted_fast1 = fmt.act_quoted_fast1;
const act_skip_ws = fmt.act_skip_ws;
const act_skip_ws_nl = fmt.act_skip_ws_nl;
const hasBit = fmt.hasBit;
const lookupWordTrans = fmt.lookupWordTrans;
const no_mask = fmt.no_mask;
const qesc_backslash = fmt.qesc_backslash;
const qesc_none = fmt.qesc_none;
const qf_esc_mask = fmt.qf_esc_mask;
const qf_multiline = fmt.qf_multiline;
const skipHSpace = fmt.skipHSpace;
const tr_pop = fmt.tr_pop;
const tr_pop_reconsume = fmt.tr_pop_reconsume;
const tr_push = fmt.tr_push;
const tr_reset = fmt.tr_reset;
const tr_set = fmt.tr_set;
const tr_set_reconsume = fmt.tr_set_reconsume;
const tr_stay = fmt.tr_stay;
const wf_call_paren = fmt.wf_call_paren;
const wtTag = fmt.wtTag;

inline fn applyTrans(mode: u8, stack: *[64]u8, sp: *usize, tr: VMTrans) u8 {
    return switch (tr.op) {
        tr_set => tr.mode,
        tr_push => blk: {
            if (sp.* < 64) {
                stack[sp.*] = if (tr.ret_mode == 0xff) mode else tr.ret_mode;
                sp.* += 1;
            }
            break :blk tr.mode;
        },
        tr_pop => blk: {
            if (sp.* > 0) {
                sp.* -= 1;
                break :blk stack[sp.*];
            }
            break :blk tr.mode;
        },
        tr_reset => blk: {
            sp.* = 0;
            break :blk tr.mode;
        },
        else => mode,
    };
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
            act_skip_ws => {
                i += 1;
                while (i < n and src[i] <= ' ' and (src[i] == ' ' or src[i] == '\t' or src[i] == '\r')) i += 1;
                continue;
            },

            act_skip_ws_nl => {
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

            act_default_run => {
                const start = i;
                i += 1;
                while (i < n and m.action[src[i]] == act_default_run) i += 1;
                if (m.default_kind != .plain) e.emit(start, i, m.default_kind);
                line_start = src[i - 1] == '\n';
                if (m.default_tr.op != tr_stay) {
                    mode = applyTrans(mode, &stack, &sp, m.default_tr);
                    m = &cm.modes[mode];
                }
                continue;
            },

            act_newline => {
                i += 1;
                line_start = true;
                if (m.newline_tr.op != tr_stay) {
                    mode = applyTrans(mode, &stack, &sp, m.newline_tr);
                    m = &cm.modes[mode];
                }
                continue;
            },

            act_pop_reconsume => {
                if (m.default_tr.op == tr_set_reconsume) {
                    mode = m.default_tr.mode;
                } else if (sp > 0) {
                    sp -= 1;
                    mode = stack[sp];
                } else {
                    mode = m.default_tr.mode;
                }
                m = &cm.modes[mode];
                continue;
            },

            act_ident_simple => {
                const wr = &cm.words[m.fast_ident_idx];
                const cont = cm.masks[wr.cont_mask];
                var end = i + 1;
                while (end < n and hasBit(cont, src[end])) end += 1;
                if (wr.table_idx >= 0) {
                    const w = src[i..end];
                    const k = cm.tableLookup(@intCast(wr.table_idx), w);
                    if (k != .plain) {
                        e.emit(i, end, k);
                        i = end;
                        line_start = false;
                        if (wr.word_trans.len > 0 and hasBit(wr.wt_first_mask, wtTag(b, src[end - 1], w.len, wr.word_trans_fold))) {
                            if (lookupWordTrans(cm, w, wr.word_trans, wr.word_trans_fold)) |wt| {
                                mode = applyTrans(mode, &stack, &sp, wt.trans);
                                m = &cm.modes[mode];
                            }
                        }
                        continue;
                    }
                }
                if ((wr.flags & wf_call_paren) != 0) {
                    const p = skipHSpace(src, end);
                    if (p < n and src[p] == '(') e.emit(i, end, .func);
                }
                i = end;
                line_start = false;
                continue;
            },

            act_ident_guard, act_ident_fast => {
                if (act == act_ident_guard and i + 1 < n and hasBit(cm.masks[m.ident_guard_mask], src[i + 1])) {
                    var matched = false;
                    for (cm.chainAt(m, cm.guardChainByte(m, b))) |r_idx| {
                        if (execRule(src, i, line_start, r_idx, cm, e)) |res| {
                            i = res.end;
                            line_start = res.end > 0 and src[res.end - 1] == '\n';
                            if (res.tr.op != tr_stay) {
                                mode = applyTrans(mode, &stack, &sp, res.tr);
                                m = &cm.modes[mode];
                            }
                            matched = true;
                            break;
                        }
                    }
                    if (matched) continue;
                }
                if (execWord(src, i, &cm.words[m.fast_ident_idx], cm, e)) |res| {
                    i = res.end;
                    line_start = false;
                    if (res.tr.op != tr_stay) {
                        mode = applyTrans(mode, &stack, &sp, res.tr);
                        m = &cm.modes[mode];
                    }
                }
                continue;
            },

            act_number_fast => {
                var end = cursor.scanNumber(src, i);
                if (m.num_suffix_mask != no_mask and end < n and hasBit(cm.masks[m.num_suffix_mask], src[end])) {
                    if (execPatMatchEnd(src, end, cm, m.num_suffix_pat)) |pat_end| {
                        end = pat_end;
                    }
                }
                e.emit(i, end, .number);
                i = end;
                line_start = false;
                if (m.num_trans.op != tr_stay) {
                    mode = applyTrans(mode, &stack, &sp, m.num_trans);
                    m = &cm.modes[mode];
                }
                continue;
            },

            act_quoted_fast0, act_quoted_fast1 => {
                const fq = &cm.quoted[m.fast_quoted_idx[act - act_quoted_fast0]];
                const esc_mode = fq.flags & qf_esc_mask;
                const multiline = (fq.flags & qf_multiline) != 0;
                const end = if (esc_mode == qesc_none) blk: {
                    const fe = scanRawQuoted(src, i + 1, fq.quote_byte, multiline);
                    e.emit(i, fe, fq.emit);
                    break :blk fe;
                } else blk: {
                    const q = fq.quote_byte;
                    var j = i + 1;
                    if (fq.stop_mask != 0) {
                        const mask = fq.stop_mask;
                        while (j < n and (quote_class[src[j]] & mask) == 0) j += 1;
                    } else if (multiline) {
                        while (j < n and src[j] != q and src[j] != '\\') j += 1;
                    } else {
                        while (j < n and src[j] != q and src[j] != '\\' and src[j] != '\n') j += 1;
                    }
                    if (j < n and src[j] == '\\') {
                        break :blk scanQuotedBackslash(src, i, j, q, multiline, esc_mode == qesc_backslash, fq.emit, e);
                    }
                    const fe = if (j < n and src[j] == q) j + 1 else j;
                    e.emit(i, fe, fq.emit);
                    break :blk fe;
                };
                i = end;
                line_start = false;
                if (fq.trans.op != tr_stay) {
                    mode = applyTrans(mode, &stack, &sp, fq.trans);
                    m = &cm.modes[mode];
                }
                continue;
            },

            act_lit_guard => {
                const lg = cm.lit_guard_pool[@as(usize, m.lit_guards.off) + cm.guardChainByte(m, b)];
                if (i + 1 < n and hasBit(cm.masks[lg.mask_idx], src[i + 1])) {
                    var matched = false;
                    for (cm.chainAt(m, lg.chain_idx)) |r_idx| {
                        if (execRule(src, i, line_start, r_idx, cm, e)) |res| {
                            if (res.end > i) {
                                i = res.end;
                                line_start = src[res.end - 1] == '\n';
                            }
                            if (res.tr.op != tr_stay) {
                                mode = applyTrans(mode, &stack, &sp, res.tr);
                                m = &cm.modes[mode];
                            }
                            matched = true;
                            break;
                        }
                    }
                    if (matched) continue;
                }
                if (lg.emit != .plain) e.emit(i, i + 1, lg.emit);
                i += 1;
                line_start = false;
                if (lg.trans.op != tr_stay) {
                    mode = applyTrans(mode, &stack, &sp, lg.trans);
                    m = &cm.modes[mode];
                }
                continue;
            },

            act_emit_single_base...act_emit_trans_base - 1 => {
                const start = i;
                i += 1;
                while (i < n and m.action[src[i]] == act) i += 1;
                e.emit(start, i, @fromBackingInt(@intCast(act - act_emit_single_base)));
                line_start = false;
                continue;
            },

            act_emit_trans_base...act_direct_base - 1 => {
                const sl = cm.fast_single_pool[@as(usize, m.fast_single.off) + (act - act_emit_trans_base)];
                if (sl.emit != .plain) e.emit(i, i + 1, sl.emit);
                i += 1;
                line_start = false;
                if (sl.trans.op != tr_stay) {
                    mode = applyTrans(mode, &stack, &sp, sl.trans);
                    m = &cm.modes[mode];
                }
                continue;
            },

            else => {},
        }

        var matched = false;
        if (act < act_chain_base) {
            if (execRule(src, i, line_start, act - act_direct_base, cm, e)) |res| {
                if (res.end > i) {
                    i = res.end;
                    line_start = src[res.end - 1] == '\n';
                }
                if (res.tr.op != tr_stay) {
                    mode = applyTrans(mode, &stack, &sp, res.tr);
                    m = &cm.modes[mode];
                }
                matched = true;
            }
        } else {
            for (cm.chainAt(m, act - act_chain_base)) |r_idx| {
                if (execRule(src, i, line_start, r_idx, cm, e)) |res| {
                    if (res.end > i) {
                        i = res.end;
                        line_start = src[res.end - 1] == '\n';
                    }
                    if (res.tr.op != tr_stay) {
                        mode = applyTrans(mode, &stack, &sp, res.tr);
                        m = &cm.modes[mode];
                    }
                    matched = true;
                    break;
                }
            }
        }
        if (matched) continue;

        if (m.default_tr.op == tr_pop_reconsume or m.default_tr.op == tr_set_reconsume) {
            if (m.default_tr.op == tr_set_reconsume) {
                mode = m.default_tr.mode;
            } else if (sp > 0) {
                sp -= 1;
                mode = stack[sp];
            } else {
                mode = m.default_tr.mode;
            }
            m = &cm.modes[mode];
            continue;
        }

        if (b == '\n') {
            if (m.default_kind != .plain) e.emit(i, i + 1, m.default_kind);
            i += 1;
            line_start = true;
            if (m.newline_tr.op != tr_stay) {
                mode = applyTrans(mode, &stack, &sp, m.newline_tr);
                m = &cm.modes[mode];
            }
            continue;
        }

        if (m.default_kind != .plain) e.emit(i, i + 1, m.default_kind);
        i += 1;
        line_start = false;
        if (m.default_tr.op != tr_stay) {
            mode = applyTrans(mode, &stack, &sp, m.default_tr);
            m = &cm.modes[mode];
        }
    }
}
