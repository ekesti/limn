const std = @import("std");
const cursor = @import("../cursor.zig");
const fmt = @import("format.zig");
const pat = @import("pat.zig");
const quoted = @import("quoted.zig");

const CompiledVM = fmt.CompiledVM;
const Emitter = fmt.Emitter;
const ExecResult = fmt.ExecResult;
const TokenKind = fmt.TokenKind;
const VMWordCheck = fmt.VMWordCheck;
const WordRule = fmt.WordRule;
const byteOrNL = fmt.byteOrNL;
const hasBit = fmt.hasBit;

const WordCheckMatch = struct {
    kind: TokenKind,
    end: usize,
};

inline fn getWsEnd(src: []const u8, end: usize, ws_end_p: *usize) usize {
    if (ws_end_p.* == std.math.maxInt(usize)) {
        ws_end_p.* = fmt.skipHSpace(src, end);
    }
    return ws_end_p.*;
}

inline fn couldHitCheck(
    src: []const u8,
    end: usize,
    ws_end_p: *usize,
    r: *const WordRule,
    cm: *const CompiledVM,
) bool {
    if (r.check_adj_mask_idx != fmt.no_off) {
        if (hasBit(cm.guard_masks[r.check_adj_mask_idx], byteOrNL(src, end))) return true;
    }
    if (r.check_ws_mask_idx != fmt.no_off) {
        const ws = getWsEnd(src, end, ws_end_p);
        if (hasBit(cm.guard_masks[r.check_ws_mask_idx], byteOrNL(src, ws))) return true;
    }
    return false;
}

noinline fn matchWordChecks(
    src: []const u8,
    w: []const u8,
    end: usize,
    ws_end_p: *usize,
    checks: []const VMWordCheck,
    when: u8,
    resumed: bool,
    cm: *const CompiledVM,
) ?WordCheckMatch {
    @branchHint(.cold);
    for (checks) |chk| {
        if (chk.when != when) continue;
        const p = if (chk.consume or chk.no_space) end else getWsEnd(src, end, ws_end_p);
        if (!hasBit(cm.masks[chk.guard_mask], byteOrNL(src, p))) continue;
        if (chk.skip_table != fmt.no_table and cm.tableLookup(chk.skip_table, w) != .plain) {
            continue;
        }
        if (pat.execPatMatchEnd(src, p, resumed, cm, chk.pat_off)) |pat_end| {
            return .{ .kind = chk.kind, .end = if (chk.consume) pat_end else end };
        }
    }
    return null;
}

inline fn checkRuleHdr(
    src: []const u8,
    pos: usize,
    line_start: bool,
    resumed: bool,
    hdr: u8,
    prev_mask: u8,
    cm: *const CompiledVM,
) bool {
    if ((hdr & fmt.hdr_at_line_start) != 0 and !line_start) return false;
    if ((hdr & fmt.hdr_prev_mask) != 0 and (pos > 0 or resumed)) {
        const pb: u8 = if (pos > 0) src[pos - 1] else '\n';
        const hit = hasBit(cm.masks[prev_mask], pb);
        if (((hdr & fmt.hdr_prev_invert) != 0) == hit) return false;
    }
    return true;
}

pub inline fn execWord(
    comptime is_fast_ident: bool,
    src: []const u8,
    pos: usize,
    r: *const WordRule,
    cm: *const CompiledVM,
    e: *Emitter,
) if (is_fast_ident) ExecResult else ?ExecResult {
    const n = src.len;
    const flags = r.flags;
    const cont = cm.masks[r.cont_mask];
    var end = pos + 1;
    while (end < n and hasBit(cont, src[end])) end += 1;

    const w = src[pos..end];
    var tr = r.trans;
    var ws_end: usize = std.math.maxInt(usize);
    const phases = r.check_phases;

    if ((phases & (1 << fmt.wc_before_table)) != 0 and couldHitCheck(src, end, &ws_end, r, cm)) {
        if (matchWordChecks(src, w, end, &ws_end, cm.wordChecks(r.checks), fmt.wc_before_table, e.isResumed(), cm)) |ck| {
            end = ck.end;
            if (ck.kind != .plain) e.emitVM(pos, end, ck.kind);
            return .{ .end = end, .tr = tr };
        }
    }

    var demoted = false;
    if (r.table_idx != fmt.no_table) {
        const k = cm.tableLookup(r.table_idx, w);
        if (k != .plain) {
            if ((phases & (1 << fmt.wc_on_table_hit)) != 0 and couldHitCheck(src, end, &ws_end, r, cm)) {
                if (matchWordChecks(src, w, end, &ws_end, cm.wordChecks(r.checks), fmt.wc_on_table_hit, e.isResumed(), cm)) |ck| {
                    end = ck.end;
                    if (ck.kind != .plain) {
                        e.emitVM(pos, end, ck.kind);
                        return .{ .end = end, .tr = tr };
                    }
                    demoted = true;
                }
            }
            if (!demoted) {
                if (k == r.kind_trans_kind and r.kind_trans.op != fmt.tr_stay) tr = r.kind_trans;
                if (r.word_trans.len > 0 and hasBit(cm.guard_masks[r.wt_mask_idx], fmt.wtTag(src[pos], src[end - 1], w.len, r.word_trans_fold))) {
                    if (fmt.lookupWordTrans(cm, w, r.word_trans, r.word_trans_fold)) |wt| tr = wt.trans;
                }
                e.emitVM(pos, end, k);
                return .{ .end = end, .tr = tr };
            }
        }
    }

    if (!is_fast_ident and (flags & fmt.wf_require_table_hit) != 0) return null;

    var kind: TokenKind = .plain;
    if ((flags & fmt.wf_camel_type) != 0 and fmt.isCamelType(w)) {
        kind = .type;
    }
    if (kind == .plain and (phases & (1 << fmt.wc_on_fallback)) != 0 and couldHitCheck(src, end, &ws_end, r, cm)) {
        if (matchWordChecks(src, w, end, &ws_end, cm.wordChecks(r.checks), fmt.wc_on_fallback, e.isResumed(), cm)) |ck| {
            end = ck.end;
            kind = ck.kind;
        }
    }
    if (kind == .plain and (flags & fmt.wf_call_paren) != 0) {
        const ws = getWsEnd(src, end, &ws_end);
        if (ws < n and src[ws] == '(') kind = .func;
    }
    if (kind == .plain) kind = r.fallback_kind;
    if (kind != .plain) e.emitVM(pos, end, kind);
    return .{ .end = end, .tr = tr };
}

pub fn execRule(
    comptime has_cp: bool,
    src: []const u8,
    pos: usize,
    line_start: bool,
    r_idx: u8,
    outer_mode: u8,
    outer_stack: []const u8,
    cm: *const CompiledVM,
    e: *Emitter,
) ?ExecResult {
    const n = src.len;
    const resumed = e.isResumed();
    const ref = cm.rule_refs[r_idx];

    switch (ref.op) {
        fmt.op_lit => {
            const r = &cm.lits[ref.sub];
            if (!checkRuleHdr(src, pos, line_start, resumed, r.hdr, r.prev_mask, cm)) return null;
            const fold = (r.flags & fmt.lf_case_insensitive) != 0;
            const req_space = (r.flags & fmt.lf_require_space_after) != 0;
            const has_next = r.next_mask != fmt.no_mask;
            const entries = cm.str_idx_pool[r.lits.off .. @as(usize, r.lits.off) + r.lits.len];
            if ((r.flags & fmt.lf_inline_bytes) != 0) {
                const c = src[pos];
                const c_lo = if (fold) std.ascii.toLower(c) else c;
                for (entries) |lit_b| {
                    const matched = if (fold) c_lo == std.ascii.toLower(lit_b) else c == lit_b;
                    if (!matched) continue;
                    const end = pos + 1;
                    if (req_space and end < n and !fmt.isWordSpace(src[end])) continue;
                    if (has_next and (end >= n or !hasBit(cm.masks[r.next_mask], src[end]))) continue;
                    if (r.emit != .plain) e.emitVM(pos, end, r.emit);
                    return .{ .end = end, .tr = r.trans };
                }
                return null;
            }
            for (entries) |s_idx| {
                const lit = cm.str(s_idx);
                if (fmt.matchPrefix(src, pos, lit, fold)) {
                    const end = pos + lit.len;
                    if (req_space and end < n and !fmt.isWordSpace(src[end])) continue;
                    if (has_next and (end >= n or !hasBit(cm.masks[r.next_mask], src[end]))) continue;
                    if (r.emit != .plain) e.emitVM(pos, end, r.emit);
                    return .{ .end = end, .tr = r.trans };
                }
            }
            return null;
        },

        fmt.op_word => {
            const r = &cm.words[ref.sub];
            if (!checkRuleHdr(src, pos, line_start, resumed, r.hdr, r.prev_mask, cm)) return null;
            return execWord(false, src, pos, r, cm, e);
        },

        fmt.op_number => {
            const r = &cm.nums[ref.sub];
            if (!checkRuleHdr(src, pos, line_start, resumed, r.hdr, r.prev_mask, cm)) return null;
            if ((r.flags & fmt.nf_dot_leading) != 0) {
                if (pos + 1 >= n or !cursor.isDigit(src[pos + 1])) return null;
            }
            var end = cursor.scanNumber(src, pos);
            if (r.suffix_mask != fmt.no_mask and end < n and hasBit(cm.masks[r.suffix_mask], src[end])) {
                if (pat.execPatMatchEnd(src, end, resumed, cm, r.suffix_pat)) |pat_end| {
                    end = pat_end;
                }
            }
            e.emitVM(pos, end, .number);
            return .{ .end = end, .tr = r.trans };
        },

        fmt.op_quoted => {
            const r = &cm.quoted[ref.sub];
            if (!checkRuleHdr(src, pos, line_start, resumed, r.hdr, r.prev_mask, cm)) return null;
            return quoted.execQuoted(src, pos, r, cm, e);
        },

        fmt.op_comment => {
            const r = &cm.comments[ref.sub];
            if (!checkRuleHdr(src, pos, line_start, resumed, r.hdr, r.prev_mask, cm)) return null;
            if ((r.flags & fmt.cf_block) != 0) {
                const open = cm.str(r.open_idx);
                if (!std.mem.startsWith(u8, src[pos..], open)) return null;
                const close_str = cm.str(r.close_idx);
                var end: usize = n;
                if ((r.flags & fmt.cf_nested) != 0) {
                    end = cursor.scanNestedComment(src, pos + open.len, open, close_str);
                } else {
                    const after = pos + open.len;
                    if (std.mem.indexOf(u8, src[after..], close_str)) |idx| {
                        end = after + idx + close_str.len;
                    }
                }
                e.emitVM(pos, end, .comment);
                return .{ .end = end, .tr = r.trans };
            }
            for (cm.str_idx_pool[r.lits.off .. @as(usize, r.lits.off) + r.lits.len]) |s_idx| {
                const lit = cm.str(s_idx);
                if (std.mem.startsWith(u8, src[pos..], lit)) {
                    const end = fmt.findNL(src, pos + lit.len, n);
                    e.emitVM(pos, end, .comment);
                    return .{ .end = end, .tr = r.trans };
                }
            }
            return null;
        },

        fmt.op_pat => {
            const r = &cm.pats[ref.sub];
            if (!checkRuleHdr(src, pos, line_start, resumed, r.hdr, r.prev_mask, cm)) return null;
            const outer: ?pat.OuterState = if (has_cp) .{
                .mode = outer_mode,
                .stack = outer_stack,
                .trans = r.trans,
            } else null;
            if (pat.runPat(true, src, pos, n, r.pat_off, resumed, cm, e, outer)) |end| {
                return .{ .end = end, .tr = r.trans };
            }
            return null;
        },

        else => return null,
    }
}
