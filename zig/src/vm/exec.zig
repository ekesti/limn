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
const VMRule = fmt.VMRule;
const VMWordCheck = fmt.VMWordCheck;
const cf_block = fmt.cf_block;
const cf_nested = fmt.cf_nested;
const findNL = fmt.findNL;
const hasBit = fmt.hasBit;
const hdr_at_line_start = fmt.hdr_at_line_start;
const hdr_prev_invert = fmt.hdr_prev_invert;
const hdr_prev_mask = fmt.hdr_prev_mask;
const isWordSpace = fmt.isWordSpace;
const lf_case_insensitive = fmt.lf_case_insensitive;
const lf_has_next_mask = fmt.lf_has_next_mask;
const lf_require_space_after = fmt.lf_require_space_after;
const lookupWordTrans = fmt.lookupWordTrans;
const matchPrefix = fmt.matchPrefix;
const nf_dot_leading = fmt.nf_dot_leading;
const nf_has_suffix = fmt.nf_has_suffix;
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
        const p = if (chk.consume) end else (ws_opt orelse blk: {
            const sp = skipHSpace(src, end);
            ws_opt = sp;
            break :blk sp;
        });
        if (p < n) {
            if (!hasBit(chk.guard, src[p])) continue;
        } else if (!hasBit(chk.guard, '\n')) {
            continue;
        }
        if (chk.skip_table >= 0 and cm.tables[@intCast(chk.skip_table)].lookup(w) != .plain) {
            continue;
        }
        if (execPatMatchEnd(src, p, cm, chk.pat_off)) |pat_end| {
            return .{ .kind = chk.kind, .end = if (chk.consume) pat_end else end };
        }
    }
    return null;
}

pub fn execRule(
    src: []const u8,
    pos: usize,
    line_start: bool,
    r: *const VMRule,
    cm: *const CompiledVM,
    e: *Emitter,
) ?ExecResult {
    const n = src.len;
    const hdr = r.hdr;
    if ((hdr & hdr_at_line_start) != 0 and !line_start) return null;
    if ((hdr & hdr_prev_mask) != 0 and pos > 0) {
        const hit = hasBit(r.prev_mask, src[pos - 1]);
        if (((hdr & hdr_prev_invert) != 0) == hit) return null;
    }

    switch (r.op) {
        op_lit => {
            const fold = (r.sub8 & lf_case_insensitive) != 0;
            const req_space = (r.sub8 & lf_require_space_after) != 0;
            const has_next = (r.sub8 & lf_has_next_mask) != 0;
            for (r.lits) |lit| {
                if (matchPrefix(src, pos, lit, fold)) {
                    const end = pos + lit.len;
                    if (req_space and end < n and !isWordSpace(src[end])) continue;
                    if (has_next and (end >= n or !hasBit(r.next_mask, src[end]))) continue;
                    if (r.emit != .plain) e.emit(pos, end, r.emit);
                    return .{ .end = end, .tr = r.trans };
                }
            }
            return null;
        },

        op_word => {
            const sub = r.sub8;
            var end = pos + 1;
            while (end < n and hasBit(r.cont_mask, src[end])) end += 1;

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
                const k = cm.tables[@intCast(r.table_idx)].lookup(w);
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
                        if (r.word_trans.len > 0) {
                            if (lookupWordTrans(w, r.word_trans, r.word_trans_fold)) |wt| tr = wt.trans;
                        }
                        e.emit(pos, end, k);
                        return .{ .end = end, .tr = tr };
                    }
                }
            }
            if ((sub & wf_require_table_hit) != 0) return null;
            if (!demoted and r.word_trans.len > 0) {
                if (lookupWordTrans(w, r.word_trans, r.word_trans_fold)) |wt| tr = wt.trans;
            }
            var kind: TokenKind = .plain;
            if (checks.len > 0) {
                if (matchWordChecks(src, w, end, checks, wc_on_fallback, cm)) |ck| {
                    end = ck.end;
                    kind = ck.kind;
                }
            }
            if (kind == .plain and (sub & wf_call_paren) != 0 and cursor.hasCallParen(src, end)) {
                kind = .func;
            }
            if (kind == .plain) kind = r.fallback_kind;
            if (kind != .plain) e.emit(pos, end, kind);
            return .{ .end = end, .tr = tr };
        },

        op_number => {
            if ((r.sub8 & nf_dot_leading) != 0 and (pos + 1 >= n or !cursor.isDigit(src[pos + 1]))) return null;
            var end = cursor.scanNumber(src, pos);
            if ((r.sub8 & nf_has_suffix) != 0 and end < n and hasBit(r.next_mask, src[end])) {
                if (execPatMatchEnd(src, end, cm, r.pat_off)) |pat_end| {
                    end = pat_end;
                }
            }
            e.emit(pos, end, .number);
            return .{ .end = end, .tr = r.trans };
        },

        op_quoted => return execQuoted(src, pos, r, e),

        op_comment => {
            if ((r.sub8 & cf_block) != 0) {
                if (!std.mem.startsWith(u8, src[pos..], r.open)) return null;
                var end: usize = n;
                if ((r.sub8 & cf_nested) != 0) {
                    end = cursor.scanNestedComment(src, pos + r.open.len, r.open, r.close_str);
                } else {
                    const after = pos + r.open.len;
                    if (std.mem.indexOf(u8, src[after..], r.close_str)) |idx| {
                        end = after + idx + r.close_str.len;
                    }
                }
                if (r.table_idx >= 0) {
                    cursor.emitSpanWithTable(src, pos, end, .comment, &cm.tables[@intCast(r.table_idx)], e);
                } else {
                    e.emit(pos, end, .comment);
                }
                return .{ .end = end, .tr = r.trans };
            }
            for (r.lits) |lit| {
                if (std.mem.startsWith(u8, src[pos..], lit)) {
                    const end = findNL(src, pos + lit.len, n);
                    if (r.table_idx >= 0) {
                        cursor.emitSpanWithTable(src, pos, end, .comment, &cm.tables[@intCast(r.table_idx)], e);
                    } else {
                        e.emit(pos, end, .comment);
                    }
                    return .{ .end = end, .tr = r.trans };
                }
            }
            return null;
        },

        op_pat => {
            var acts: [16]PatAction = undefined;
            if (runPat(src, pos, n, r.pat_off, cm, e, &acts)) |end| {
                return .{ .end = end, .tr = r.trans };
            }
            return null;
        },

        else => return null,
    }
}
