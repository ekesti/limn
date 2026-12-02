const std = @import("std");
const cursor = @import("../cursor.zig");
const fmt = @import("format.zig");
const pat = @import("pat.zig");
const quoted = @import("quoted.zig");

const PatAction = pat.PatAction;
const execPatMatchEnd = pat.execPatMatchEnd;
const runPat = pat.runPat;
const execQuoted = quoted.execQuoted;
const CompiledVM = fmt.CompiledVM;
const Emitter = fmt.Emitter;
const ExecResult = fmt.ExecResult;
const TokenKind = fmt.TokenKind;
const VMWordCheck = fmt.VMWordCheck;
const WordRule = fmt.WordRule;
const cf_block = fmt.cf_block;
const cf_nested = fmt.cf_nested;
const findNL = fmt.findNL;
const hasBit = fmt.hasBit;
const hdr_at_line_start = fmt.hdr_at_line_start;
const hdr_prev_invert = fmt.hdr_prev_invert;
const hdr_prev_mask = fmt.hdr_prev_mask;
const isWordSpace = fmt.isWordSpace;
const lf_case_insensitive = fmt.lf_case_insensitive;
const lf_require_space_after = fmt.lf_require_space_after;
const lookupWordTrans = fmt.lookupWordTrans;
const matchPrefix = fmt.matchPrefix;
const nf_dot_leading = fmt.nf_dot_leading;
const no_mask = fmt.no_mask;
const op_comment = fmt.op_comment;
const op_lit = fmt.op_lit;
const op_number = fmt.op_number;
const op_pat = fmt.op_pat;
const op_quoted = fmt.op_quoted;
const op_word = fmt.op_word;
const skipHSpace = fmt.skipHSpace;
const tr_stay = fmt.tr_stay;
const wc_before_table = fmt.wc_before_table;
const wc_on_fallback = fmt.wc_on_fallback;
const wc_on_table_hit = fmt.wc_on_table_hit;
const wf_call_paren = fmt.wf_call_paren;
const wf_require_table_hit = fmt.wf_require_table_hit;
const wtTag = fmt.wtTag;

pub const WordCheckMatch = struct {
    kind: TokenKind,
    end: usize,
};

pub fn matchWordChecks(
    src: []const u8,
    w: []const u8,
    end: usize,
    checks: []const VMWordCheck,
    when: u8,
    cm: *const CompiledVM,
) ?WordCheckMatch {
    const n = src.len;
    var ws_opt: ?usize = null;
    for (checks) |chk| {
        if (chk.when != when) continue;
        const p = if (chk.consume or chk.no_space) end else (ws_opt orelse blk: {
            const sp = skipHSpace(src, end);
            ws_opt = sp;
            break :blk sp;
        });
        const guard = cm.masks[chk.guard_mask];
        if (p < n) {
            if (!hasBit(guard, src[p])) continue;
        } else if (!hasBit(guard, '\n')) {
            continue;
        }
        if (chk.skip_table >= 0 and cm.tableLookup(@intCast(chk.skip_table), w) != .plain) {
            continue;
        }
        if (execPatMatchEnd(src, p, cm, chk.pat_off)) |pat_end| {
            return .{ .kind = chk.kind, .end = if (chk.consume) pat_end else end };
        }
    }
    return null;
}

inline fn checkRuleHdr(
    src: []const u8,
    pos: usize,
    line_start: bool,
    hdr: u8,
    prev_mask: u8,
    cm: *const CompiledVM,
) bool {
    if ((hdr & hdr_at_line_start) != 0 and !line_start) return false;
    if ((hdr & hdr_prev_mask) != 0 and pos > 0) {
        const hit = hasBit(cm.masks[prev_mask], src[pos - 1]);
        if (((hdr & hdr_prev_invert) != 0) == hit) return false;
    }
    return true;
}

pub fn execWord(
    src: []const u8,
    pos: usize,
    r: *const WordRule,
    cm: *const CompiledVM,
    e: *Emitter,
) ?ExecResult {
    const n = src.len;
    const flags = r.flags;
    const cont = cm.masks[r.cont_mask];
    var end = pos + 1;
    while (end < n and hasBit(cont, src[end])) end += 1;

    const w = src[pos..end];
    var tr = r.trans;
    const checks = r.checks[0..r.n_checks];
    if (checks.len > 0) {
        if (matchWordChecks(src, w, end, checks, wc_before_table, cm)) |ck| {
            end = ck.end;
            if (ck.kind != .plain) e.emit(pos, end, ck.kind);
            return .{ .end = end, .tr = tr };
        }
    }
    var demoted = false;
    if (r.table_idx >= 0) {
        const k = cm.tableLookup(@intCast(r.table_idx), w);
        if (k != .plain) {
            if (checks.len > 0) {
                if (matchWordChecks(src, w, end, checks, wc_on_table_hit, cm)) |ck| {
                    end = ck.end;
                    if (ck.kind != .plain) {
                        e.emit(pos, end, ck.kind);
                        return .{ .end = end, .tr = tr };
                    }
                    demoted = true;
                }
            }
            if (!demoted) {
                if (k == r.kind_trans_kind and r.kind_trans.op != tr_stay) tr = r.kind_trans;
                if (r.word_trans.len > 0 and hasBit(r.wt_first_mask, wtTag(src[pos], src[end - 1], w.len, r.word_trans_fold))) {
                    if (lookupWordTrans(cm, w, r.word_trans, r.word_trans_fold)) |wt| tr = wt.trans;
                }
                e.emit(pos, end, k);
                return .{ .end = end, .tr = tr };
            }
        }
    }
    if ((flags & wf_require_table_hit) != 0) return null;
    var kind: TokenKind = .plain;
    if (checks.len > 0) {
        if (matchWordChecks(src, w, end, checks, wc_on_fallback, cm)) |ck| {
            end = ck.end;
            kind = ck.kind;
        }
    }
    if (kind == .plain and (flags & wf_call_paren) != 0 and cursor.hasCallParen(src, end)) {
        kind = .func;
    }
    if (kind == .plain) kind = r.fallback_kind;
    if (kind != .plain) e.emit(pos, end, kind);
    return .{ .end = end, .tr = tr };
}

pub fn execRule(
    src: []const u8,
    pos: usize,
    line_start: bool,
    r_idx: u8,
    cm: *const CompiledVM,
    e: *Emitter,
) ?ExecResult {
    const n = src.len;
    const ref = cm.rule_refs[r_idx];

    switch (ref.op) {
        op_lit => {
            const r = &cm.lits[ref.sub];
            if (!checkRuleHdr(src, pos, line_start, r.hdr, r.prev_mask, cm)) return null;
            const fold = (r.flags & lf_case_insensitive) != 0;
            const req_space = (r.flags & lf_require_space_after) != 0;
            const has_next = r.next_mask != no_mask;
            for (cm.str_idx_pool[r.lits.off .. @as(usize, r.lits.off) + r.lits.len]) |s_idx| {
                const lit = cm.str(s_idx);
                if (matchPrefix(src, pos, lit, fold)) {
                    const end = pos + lit.len;
                    if (req_space and end < n and !isWordSpace(src[end])) continue;
                    if (has_next and (end >= n or !hasBit(cm.masks[r.next_mask], src[end]))) continue;
                    if (r.emit != .plain) e.emit(pos, end, r.emit);
                    return .{ .end = end, .tr = r.trans };
                }
            }
            return null;
        },

        op_word => {
            const r = &cm.words[ref.sub];
            if (!checkRuleHdr(src, pos, line_start, r.hdr, r.prev_mask, cm)) return null;
            return execWord(src, pos, r, cm, e);
        },

        op_number => {
            const r = &cm.nums[ref.sub];
            if (!checkRuleHdr(src, pos, line_start, r.hdr, r.prev_mask, cm)) return null;
            if ((r.flags & nf_dot_leading) != 0 and (pos + 1 >= n or !cursor.isDigit(src[pos + 1]))) return null;
            var end = cursor.scanNumber(src, pos);
            if (r.suffix_mask != no_mask and end < n and hasBit(cm.masks[r.suffix_mask], src[end])) {
                if (execPatMatchEnd(src, end, cm, r.suffix_pat)) |pat_end| {
                    end = pat_end;
                }
            }
            e.emit(pos, end, .number);
            return .{ .end = end, .tr = r.trans };
        },

        op_quoted => {
            const r = &cm.quoted[ref.sub];
            if (!checkRuleHdr(src, pos, line_start, r.hdr, r.prev_mask, cm)) return null;
            return execQuoted(src, pos, r, cm, e);
        },

        op_comment => {
            const r = &cm.comments[ref.sub];
            if (!checkRuleHdr(src, pos, line_start, r.hdr, r.prev_mask, cm)) return null;
            if ((r.flags & cf_block) != 0) {
                const open = cm.str(r.open_idx);
                if (!std.mem.startsWith(u8, src[pos..], open)) return null;
                const close_str = cm.str(r.close_idx);
                var end: usize = n;
                if ((r.flags & cf_nested) != 0) {
                    end = cursor.scanNestedComment(src, pos + open.len, open, close_str);
                } else {
                    const after = pos + open.len;
                    if (std.mem.indexOf(u8, src[after..], close_str)) |idx| {
                        end = after + idx + close_str.len;
                    }
                }
                e.emit(pos, end, .comment);
                return .{ .end = end, .tr = r.trans };
            }
            for (cm.str_idx_pool[r.lits.off .. @as(usize, r.lits.off) + r.lits.len]) |s_idx| {
                const lit = cm.str(s_idx);
                if (std.mem.startsWith(u8, src[pos..], lit)) {
                    const end = findNL(src, pos + lit.len, n);
                    e.emit(pos, end, .comment);
                    return .{ .end = end, .tr = r.trans };
                }
            }
            return null;
        },

        op_pat => {
            const r = &cm.pats[ref.sub];
            if (!checkRuleHdr(src, pos, line_start, r.hdr, r.prev_mask, cm)) return null;
            var acts: [16]PatAction = undefined;
            if (runPat(src, pos, n, r.pat_off, cm, e, &acts)) |end| {
                return .{ .end = end, .tr = r.trans };
            }
            return null;
        },

        else => return null,
    }
}
