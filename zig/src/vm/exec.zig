const std = @import("std");
const cursor = @import("../cursor.zig");
const fmt = @import("format.zig");
const pat = @import("pat.zig");
const quoted = @import("quoted.zig");

const PatAction = pat.PatAction;
const execPatMatch = pat.execPatMatch;
const runPat = pat.runPat;
const execQuoted = quoted.execQuoted;
const CompiledVM = fmt.CompiledVM;
const Emitter = fmt.Emitter;
const ExecResult = fmt.ExecResult;
const TokenKind = fmt.TokenKind;
const VMRule = fmt.VMRule;
const byte_cc = fmt.byte_cc;
const cf_block = fmt.cf_block;
const cf_emit_todo = fmt.cf_emit_todo;
const cf_nested = fmt.cf_nested;
const findNL = fmt.findNL;
const hasBit = fmt.hasBit;
const hdr_at_line_start = fmt.hdr_at_line_start;
const hdr_boundary = fmt.hdr_boundary;
const hdr_prev_not = fmt.hdr_prev_not;
const isWordSpace = fmt.isWordSpace;
const lf_case_insensitive = fmt.lf_case_insensitive;
const lf_has_next_mask = fmt.lf_has_next_mask;
const lf_require_space_after = fmt.lf_require_space_after;
const lookupWordTrans = fmt.lookupWordTrans;
const matchPrefix = fmt.matchPrefix;
const nf_dot_leading = fmt.nf_dot_leading;
const nf_require_non_ident_after = fmt.nf_require_non_ident_after;
const op_comment = fmt.op_comment;
const op_lit = fmt.op_lit;
const op_number = fmt.op_number;
const op_pat = fmt.op_pat;
const op_quoted = fmt.op_quoted;
const op_word = fmt.op_word;
const skipHSpace = fmt.skipHSpace;
const tr_stay = fmt.tr_stay;
const wf_bang_macro = fmt.wf_bang_macro;
const wf_call_paren = fmt.wf_call_paren;
const wf_has_after_pat = fmt.wf_has_after_pat;
const wf_has_extra_cont = fmt.wf_has_extra_cont;
const wf_has_kwd_call_pat = fmt.wf_has_kwd_call_pat;
const wf_has_pre_pat = fmt.wf_has_pre_pat;
const wf_require_table_hit = fmt.wf_require_table_hit;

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
    if ((hdr & hdr_prev_not) != 0 and pos > 0 and (byte_cc[src[pos - 1]] & r.prev_not) != 0) return null;
    if ((hdr & hdr_boundary) != 0 and pos > 0 and !hasBit(r.boundary_mask, src[pos - 1])) return null;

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
            const sub = r.sub16;
            var end = pos + 1;
            if ((sub & wf_has_extra_cont) != 0) {
                while (end < n and ((byte_cc[src[end]] & r.cont_cc) != 0 or hasBit(r.extra_cont, src[end]))) end += 1;
            } else {
                while (end < n and (byte_cc[src[end]] & r.cont_cc) != 0) end += 1;
            }
            if ((sub & wf_bang_macro) != 0 and end < n and src[end] == '!') {
                e.emit(pos, end + 1, .func);
                return .{ .end = end + 1, .tr = r.trans };
            }

            const w = src[pos..end];
            var tr = r.trans;
            var kind: TokenKind = .plain;
            if ((sub & wf_has_pre_pat) != 0) {
                const p = skipHSpace(src, end);
                if (p < n and hasBit(r.pre_guard, src[p]) and execPatMatch(src, p, cm, r.pre_pat_off)) {
                    return .{ .end = end, .tr = tr };
                }
            }
            if (r.table_idx >= 0) {
                const k = cm.tables[@intCast(r.table_idx)].lookup(w);
                if (k != .plain) {
                    if ((sub & wf_has_kwd_call_pat) != 0) {
                        const p = skipHSpace(src, end);
                        if (p < n and hasBit(r.kwd_call_guard, src[p]) and
                            (r.kwd_call_skip_table < 0 or cm.tables[@intCast(r.kwd_call_skip_table)].lookup(w) == .plain) and
                            execPatMatch(src, p, cm, r.kwd_call_pat_off))
                        {
                            e.emit(pos, end, .func);
                            return .{ .end = end, .tr = tr };
                        }
                    }
                    if (k == .keyword and r.kwd_trans.op != tr_stay) tr = r.kwd_trans;
                    if (r.word_trans.len > 0) {
                        if (lookupWordTrans(w, r.word_trans)) |wt| tr = wt.trans;
                    }
                    e.emit(pos, end, k);
                    return .{ .end = end, .tr = tr };
                }
            }
            if ((sub & wf_require_table_hit) != 0) return null;
            if (r.word_trans.len > 0) {
                if (lookupWordTrans(w, r.word_trans)) |wt| tr = wt.trans;
            }
            if ((sub & wf_has_after_pat) != 0) {
                const p = skipHSpace(src, end);
                if (p < n and hasBit(r.after_guard, src[p]) and execPatMatch(src, p, cm, r.after_pat_off)) {
                    kind = r.after_kind;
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
            const end = cursor.scanNumber(src, pos);
            if ((r.sub8 & nf_require_non_ident_after) != 0 and end < n and (cursor.isIdentCont(src[end]) or src[end] == '-')) {
                return null;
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
                    var c = cursor.Cursor{ .src = src, .pos = pos + r.open.len };
                    c.scanNestedComment(r.open, r.close_str);
                    end = c.pos;
                } else {
                    const after = pos + r.open.len;
                    if (std.mem.indexOf(u8, src[after..], r.close_str)) |idx| {
                        end = after + idx + r.close_str.len;
                    }
                }
                if ((r.sub8 & cf_emit_todo) != 0) {
                    cursor.emitCommentWithTodo(src, pos, end, e);
                } else {
                    e.emit(pos, end, .comment);
                }
                return .{ .end = end, .tr = r.trans };
            }
            for (r.lits) |lit| {
                if (std.mem.startsWith(u8, src[pos..], lit)) {
                    const end = findNL(src, pos + lit.len, n);
                    if ((r.sub8 & cf_emit_todo) != 0) {
                        cursor.emitCommentWithTodo(src, pos, end, e);
                    } else {
                        e.emit(pos, end, .comment);
                    }
                    return .{ .end = end, .tr = r.trans };
                }
            }
            return null;
        },

        op_pat => {
            var acts: [8]PatAction = undefined;
            if (runPat(src, pos, n, 0, 0, r.pat_off, cm, e, &acts)) |end| {
                return .{ .end = end, .tr = r.trans };
            }
            return null;
        },

        else => return null,
    }
}
