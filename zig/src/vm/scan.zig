const cursor = @import("../cursor.zig");
const exec = @import("exec.zig");
const fmt = @import("format.zig");
const pat = @import("pat.zig");
const quoted = @import("quoted.zig");

const execRule = exec.execRule;
const execPatMatch = pat.execPatMatch;
const quotedColonKind = quoted.quotedColonKind;
const scanRawQuoted = quoted.scanRawQuoted;
const scanQuotedEscTail = quoted.scanQuotedEscTail;
const scanQuotedNonRaw = quoted.scanQuotedNonRaw;
const CompiledVM = fmt.CompiledVM;
const Emitter = fmt.Emitter;
const TokenKind = fmt.TokenKind;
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
const skipHSpace = fmt.skipHSpace;
const tr_pop = fmt.tr_pop;
const tr_pop_reconsume = fmt.tr_pop_reconsume;
const tr_push = fmt.tr_push;
const tr_reset = fmt.tr_reset;
const tr_reset_if_empty = fmt.tr_reset_if_empty;
const tr_set = fmt.tr_set;
const tr_set_reconsume = fmt.tr_set_reconsume;
const tr_stay = fmt.tr_stay;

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
        tr_reset_if_empty => if (sp.* == 0) tr.mode else mode,
        else => mode,
    };
}

pub fn scanVM(src: []const u8, cm: *const CompiledVM, e: *Emitter) void {
    const n = src.len;
    if (n == 0) return;
    var stack: [64]u8 = undefined;
    var sp: usize = 0;
    var mode: u8 = cm.start_mode;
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
                const fi = &m.fast_ident;
                var end = i + 1;
                while (end < n and fi.cont[src[end]] != 0) end += 1;
                if (end < n and src[end] == '!' and fi.bang_macro) {
                    e.emit(i, end + 1, .func);
                    i = end + 1;
                    line_start = false;
                    continue;
                }
                if (fi.table_idx >= 0) {
                    const w = src[i..end];
                    const k = cm.tables[@intCast(fi.table_idx)].lookup(w);
                    if (k != .plain) {
                        e.emit(i, end, k);
                        i = end;
                        line_start = false;
                        if (fi.word_trans.len > 0 and hasBit(fi.wt_first_mask, b)) {
                            if (lookupWordTrans(w, fi.word_trans)) |wt| {
                                mode = applyTrans(mode, &stack, &sp, wt.trans);
                                m = &cm.modes[mode];
                            }
                        }
                        continue;
                    }
                }
                if (fi.call_paren) {
                    const p = skipHSpace(src, end);
                    if (p < n and src[p] == '(') e.emit(i, end, .func);
                }
                i = end;
                line_start = false;
                continue;
            },

            act_ident_guard, act_ident_fast => {
                if (act == act_ident_guard and i + 1 < n and hasBit(m.ident_guard_mask, src[i + 1])) {
                    var matched = false;
                    for (m.chains[m.guard_chain[b]]) |r_idx| {
                        if (execRule(src, i, line_start, &cm.rules[r_idx], cm, e)) |res| {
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
                const fi = &m.fast_ident;
                var end = i + 1;
                while (end < n and fi.cont[src[end]] != 0) end += 1;
                if (fi.bang_macro and end < n and src[end] == '!') {
                    e.emit(i, end + 1, .func);
                    i = end + 1;
                    line_start = false;
                    if (fi.trans.op != tr_stay) {
                        mode = applyTrans(mode, &stack, &sp, fi.trans);
                        m = &cm.modes[mode];
                    }
                    continue;
                }

                const w = src[i..end];
                var next_tr = fi.trans;
                var kind: TokenKind = .plain;
                var pre_matched = false;
                if (fi.has_pre_pat) {
                    const p = skipHSpace(src, end);
                    if (p < n and hasBit(fi.pre_guard, src[p]) and execPatMatch(src, p, cm, fi.pre_pat_off)) {
                        pre_matched = true;
                    }
                }
                if (!pre_matched and fi.table_idx >= 0) {
                    const k = cm.tables[@intCast(fi.table_idx)].lookup(w);
                    if (k != .plain) {
                        if (fi.has_kwd_call_pat) {
                            const p = skipHSpace(src, end);
                            if (p < n and hasBit(fi.kwd_call_guard, src[p]) and
                                (fi.kwd_call_skip_table < 0 or cm.tables[@intCast(fi.kwd_call_skip_table)].lookup(w) == .plain) and
                                execPatMatch(src, p, cm, fi.kwd_call_pat_off))
                            {
                                kind = .func;
                                pre_matched = true;
                            }
                        }
                        if (!pre_matched) {
                            kind = k;
                            if (k == .keyword and fi.kwd_trans.op != tr_stay) next_tr = fi.kwd_trans;
                            if (fi.word_trans.len > 0 and hasBit(fi.wt_first_mask, b)) {
                                if (lookupWordTrans(w, fi.word_trans)) |wt| next_tr = wt.trans;
                            }
                            pre_matched = true;
                        }
                    }
                }
                if (!pre_matched) {
                    if (fi.non_table_word_trans.len > 0 and hasBit(fi.non_table_wt_mask, b)) {
                        if (lookupWordTrans(w, fi.non_table_word_trans)) |wt| next_tr = wt.trans;
                    }
                    if (fi.has_after_pat) {
                        const p = skipHSpace(src, end);
                        if (p < n and hasBit(fi.after_guard, src[p]) and execPatMatch(src, p, cm, fi.after_pat_off)) {
                            kind = fi.after_kind;
                        }
                    }
                    if (kind == .plain and fi.call_paren) {
                        const p = skipHSpace(src, end);
                        if (p < n and src[p] == '(') kind = .func;
                    }
                    if (kind == .plain) kind = fi.fallback_kind;
                }
                if (kind != .plain) e.emit(i, end, kind);
                i = end;
                line_start = false;
                if (next_tr.op != tr_stay) {
                    mode = applyTrans(mode, &stack, &sp, next_tr);
                    m = &cm.modes[mode];
                }
                continue;
            },

            act_number_fast => {
                const end = cursor.scanNumber(src, i);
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
                const fq = &m.fast_quoted[act - act_quoted_fast0];
                const end = if (fq.raw) blk: {
                    const fe = scanRawQuoted(src, i + 1, fq.quote_byte, fq.multiline);
                    const kind = if (fq.colon_key) quotedColonKind(src, fe, fq.emit) else fq.emit;
                    e.emit(i, fe, kind);
                    break :blk fe;
                } else blk: {
                    const q = fq.quote_byte;
                    const stop = &fq.stop;
                    var j = i + 1;
                    while (j < n and stop[src[j]] == 0) j += 1;
                    if (j < n and src[j] == '\\') {
                        if (!fq.colon_key and fq.escapes) {
                            break :blk scanQuotedEscTail(src, i, j, q, fq.multiline, fq.emit, e);
                        }
                        break :blk scanQuotedNonRaw(src, i, j, q, fq.multiline, fq.escapes, fq.colon_key, fq.emit, e);
                    }
                    const fe = if (j < n and src[j] == q) j + 1 else j;
                    const kind = if (fq.colon_key) quotedColonKind(src, fe, fq.emit) else fq.emit;
                    e.emit(i, fe, kind);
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
                const lg = m.lit_guards[m.guard_chain[b]];
                if (i + 1 < n and hasBit(lg.mask, src[i + 1])) {
                    var matched = false;
                    for (m.chains[lg.chain_idx]) |r_idx| {
                        if (execRule(src, i, line_start, &cm.rules[r_idx], cm, e)) |res| {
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
                const sl = m.fast_single[act - act_emit_trans_base];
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
            if (execRule(src, i, line_start, &cm.rules[act - act_direct_base], cm, e)) |res| {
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
            for (m.chains[act - act_chain_base]) |r_idx| {
                if (execRule(src, i, line_start, &cm.rules[r_idx], cm, e)) |res| {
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
