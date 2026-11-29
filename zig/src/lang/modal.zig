const std = @import("std");
const cursor = @import("../cursor.zig");
const engine = @import("../engine.zig");
const shared = @import("shared.zig");
const token = @import("../token.zig");
const wordtable = @import("../wordtable.zig");

const Emitter = engine.Emitter;
const Grammar = engine.Grammar;
const TokenKind = token.TokenKind;
const WordGroup = wordtable.WordGroup;
const WordTable = wordtable.WordTable;

pub const TransOp = enum {
    stay,
    set,
    push,
    pop,
    reset,
    reset_if_empty,
    pop_reconsume,
};

pub const ModalTrans = struct {
    op: TransOp = .stay,
    mode: u8 = 0,
    ret_mode: u8 = 0xff,
};

pub const tr_pop_re: ModalTrans = .{ .op = .pop_reconsume };

pub fn trSet(m: u8) ModalTrans {
    return .{ .op = .set, .mode = m };
}

pub fn trPush(m: u8, ret: u8) ModalTrans {
    return .{ .op = .push, .mode = m, .ret_mode = ret };
}

pub fn trPop(m: u8) ModalTrans {
    return .{ .op = .pop, .mode = m };
}

pub fn trReset(m: u8) ModalTrans {
    return .{ .op = .reset, .mode = m };
}

pub fn trResetEmpty(m: u8) ModalTrans {
    return .{ .op = .reset_if_empty, .mode = m };
}

pub const WordTrans = struct {
    word: []const u8,
    trans: ModalTrans,
};

pub const RuleKind = enum {
    lit,
    comment_eol,
    comment_block,
    quoted,
    balanced,
    prefixed,
    word,
    number,
    span_to_eol,
};

pub const NumStyle = enum {
    standard,
    simple_float,
    toml_num,
    json_num,
    css_num,
    asm_dollar_num,
};

pub const cc_alpha: u8 = 1 << 0;
pub const cc_digit: u8 = 1 << 1;
pub const cc_under: u8 = 1 << 2;
pub const cc_nonascii: u8 = 1 << 3;
pub const cc_hyphen: u8 = 1 << 4;
pub const cc_dot: u8 = 1 << 5;
pub const cc_colon: u8 = 1 << 6;
pub const cc_nonspace: u8 = 1 << 7;
pub const cc_ident_start: u8 = cc_alpha | cc_under | cc_nonascii;
pub const cc_ident_cont: u8 = cc_alpha | cc_digit | cc_under | cc_nonascii;

const byte_cc: [256]u8 = blk: {
    var t: [256]u8 = undefined;
    for (0..256) |b| {
        var c: u8 = 0;
        if ((b >= 'a' and b <= 'z') or (b >= 'A' and b <= 'Z')) {
            c |= cc_alpha;
        } else if (b >= '0' and b <= '9') {
            c |= cc_digit;
        } else if (b == '_') {
            c |= cc_under;
        } else if (b >= 0x80) {
            c |= cc_nonascii;
        } else if (b == '-') {
            c |= cc_hyphen;
        } else if (b == '.') {
            c |= cc_dot;
        } else if (b == ':') {
            c |= cc_colon;
        }
        if (b != ' ' and b != '\t' and b != '\r' and b != '\n') {
            c |= cc_nonspace;
        }
        t[b] = c;
    }
    break :blk t;
};

pub const f_at_line_start: u32 = 1 << 0;
pub const f_line_start_or_space: u32 = 1 << 1;
pub const f_require_space_or_eof: u32 = 1 << 2;
pub const f_case_insensitive: u32 = 1 << 3;
pub const f_emit_todo: u32 = 1 << 4;
pub const f_nested: u32 = 1 << 5;
pub const f_multiline: u32 = 1 << 6;
pub const f_raw: u32 = 1 << 7;
pub const f_escapes: u32 = 1 << 8;
pub const f_doubled_quote: u32 = 1 << 9;
pub const f_triple: u32 = 1 << 10;
pub const f_to_eol: u32 = 1 << 11;
pub const f_req_nonempty_unclose: u32 = 1 << 12;
pub const f_lookahead_colon_prop: u32 = 1 << 13;
pub const f_hex_color_check: u32 = 1 << 14;
pub const f_require_delim: u32 = 1 << 15;
pub const f_require_table_hit: u32 = 1 << 16;
pub const f_trim_right: u32 = 1 << 17;
pub const f_call_paren_no_space: u32 = 1 << 18;
pub const f_call_paren_spaces: u32 = 1 << 19;
pub const f_repeat_prefix: u32 = 1 << 20;
pub const f_require_space_after: u32 = 1 << 21;
pub const f_next_rune: u32 = 1 << 22;
pub const f_bat_percent: u32 = 1 << 23;
pub const f_bareword: u32 = 1 << 24;
pub const f_signed: u32 = 1 << 25;
pub const f_strict_num: u32 = 1 << 26;

pub const WordTableSpec = struct {
    fold_case: bool = false,
    groups: []const WordGroup,
};

pub const ModalRuleSpec = struct {
    kind: RuleKind,
    lits: []const []const u8 = &.{},
    open: []const u8 = "",
    close: []const u8 = "",
    delim_bytes: []const u8 = "",
    boundary_bytes: []const u8 = "",
    stop_bytes: []const u8 = "",
    units: []const []const u8 = &.{},
    emit: TokenKind = .plain,
    fallback_kind: TokenKind = .plain,
    lookahead_colon_kind: TokenKind = .plain,
    suffix_colon_kind: TokenKind = .plain,
    trans: ModalTrans = .{},
    suffix_colon_trans: ModalTrans = .{},
    word_trans: []const WordTrans = &.{},
    table_idx: i8 = -1,
    num_style: NumStyle = .standard,
    quote_byte: u8 = 0,
    close_byte: u8 = 0,
    start_cc: u8 = 0,
    cont_cc: u8 = 0,
    prev_not: u8 = 0,
    flags: u32 = 0,
};

pub const ModalModeSpec = struct {
    default_kind: TokenKind = .plain,
    skip_spaces: bool = false,
    newline_trans: ModalTrans = .{},
    default_trans: ModalTrans = .{},
    rules: []const u8,
};

pub const ModalSpec = struct {
    name: []const u8,
    aliases: []const []const u8 = &.{},
    tables: []const WordTableSpec = &.{},
    rules: []const ModalRuleSpec,
    modes: []const ModalModeSpec,
};

const CompiledRule = struct {
    spec: ModalRuleSpec,
    boundary_mask: [256]bool,
    delim_mask: [256]bool,
    stop_mask: [256]bool,
    unit_single_pct: bool,
};

const CompiledMode = struct {
    spec: ModalModeSpec,
    dispatch: [256]u32,
    rule_idx: [32]u8,
};

fn makeByteMaskComptime(s: []const u8) [256]bool {
    var m = std.mem.zeroes([256]bool);
    for (s) |b| m[b] = true;
    return m;
}

fn compileRuleComptime(rs: ModalRuleSpec) CompiledRule {
    return .{
        .spec = rs,
        .boundary_mask = makeByteMaskComptime(rs.boundary_bytes),
        .delim_mask = makeByteMaskComptime(rs.delim_bytes),
        .stop_mask = makeByteMaskComptime(rs.stop_bytes),
        .unit_single_pct = rs.units.len == 1 and std.mem.eql(u8, rs.units[0], "%"),
    };
}

fn setLitLeadComptime(dispatch: *[256]u32, bit: u32, first: u8, fold: bool) void {
    if (fold and ((first >= 'a' and first <= 'z') or (first >= 'A' and first <= 'Z'))) {
        dispatch[first | 32] |= bit;
        dispatch[first & ~@as(u8, 32)] |= bit;
        return;
    }
    dispatch[first] |= bit;
}

fn compileModeComptime(ms: ModalModeSpec, rules: []const CompiledRule) CompiledMode {
    var dispatch = std.mem.zeroes([256]u32);
    var rule_idx = std.mem.zeroes([32]u8);

    for (ms.rules, 0..) |pool_idx, ri| {
        rule_idx[ri] = pool_idx;
        const cr = rules[pool_idx];
        const rs = cr.spec;
        const bit: u32 = @as(u32, 1) << @intCast(ri);

        switch (rs.kind) {
            .lit, .comment_eol => {
                const fold = (rs.flags & f_case_insensitive) != 0;
                for (rs.lits) |lit| {
                    if (lit.len > 0) {
                        setLitLeadComptime(&dispatch, bit, lit[0], fold);
                    }
                }
            },
            .comment_block, .balanced, .span_to_eol => {
                if (rs.open.len > 0) dispatch[rs.open[0]] |= bit;
            },
            .quoted, .prefixed => dispatch[rs.quote_byte] |= bit,
            .word => {
                if ((rs.flags & (f_bareword | f_to_eol)) != 0) {
                    for (0..256) |b| {
                        if (!cr.stop_mask[b]) dispatch[b] |= bit;
                    }
                } else {
                    for (0..256) |b| {
                        if ((byte_cc[b] & rs.start_cc) != 0) dispatch[b] |= bit;
                    }
                }
            },
            .number => {
                for ('0'..'9' + 1) |b| dispatch[b] |= bit;
                switch (rs.num_style) {
                    .toml_num => {
                        if ((rs.flags & f_signed) != 0) {
                            dispatch['+'] |= bit;
                            dispatch['-'] |= bit;
                        }
                    },
                    .json_num => dispatch['-'] |= bit,
                    .css_num => dispatch['.'] |= bit,
                    .asm_dollar_num => dispatch['$'] |= bit,
                    else => {},
                }
            },
        }
    }

    return .{ .spec = ms, .dispatch = dispatch, .rule_idx = rule_idx };
}

pub fn makeModalGrammar(comptime spec: ModalSpec) Grammar {
    @setEvalBranchQuota(500_000);
    const compiled_tables: [spec.tables.len]WordTable = comptime blk: {
        var t: [spec.tables.len]WordTable = undefined;
        for (spec.tables, 0..) |ts, i| {
            t[i] = WordTable.initComptime(ts.fold_case, ts.groups);
        }
        break :blk t;
    };
    const compiled_rules: [spec.rules.len]CompiledRule = comptime blk: {
        var r: [spec.rules.len]CompiledRule = undefined;
        for (spec.rules, 0..) |rs, i| {
            r[i] = compileRuleComptime(rs);
        }
        break :blk r;
    };
    const compiled_modes: [spec.modes.len]CompiledMode = comptime blk: {
        var m: [spec.modes.len]CompiledMode = undefined;
        for (spec.modes, 0..) |ms, i| {
            m[i] = compileModeComptime(ms, &compiled_rules);
        }
        break :blk m;
    };

    const S = struct {
        fn scan(src: []const u8, e: *Emitter) void {
            scanModal(src, &compiled_tables, &compiled_rules, &compiled_modes, e);
        }
    };
    return .{
        .name = spec.name,
        .aliases = spec.aliases,
        .scan = S.scan,
    };
}

fn isHexColor(w: []const u8) bool {
    if (w.len != 3 and w.len != 4 and w.len != 6 and w.len != 8) return false;
    for (w) |c| {
        if (!std.ascii.isHex(c)) return false;
    }
    return true;
}

fn matchCloseByte(src: []const u8, end: usize, close_byte: u8) usize {
    if (close_byte == 0) return end;
    return if (end < src.len and src[end] == close_byte) end + 1 else 0;
}

fn scanPrefixedBody(
    src: []const u8,
    pos: usize,
    start_cc: u8,
    cont_cc: u8,
    close_byte: u8,
    flags: u32,
) usize {
    const n = src.len;
    if ((flags & f_next_rune) != 0) {
        return if (pos + 1 < n) shared.nextRuneEnd(src, pos + 1) else 0;
    }
    if ((flags & f_bat_percent) != 0) {
        if (pos + 2 < n and src[pos + 1] == '%' and std.ascii.isAlphabetic(src[pos + 2])) {
            return pos + 3;
        }
        if (pos + 2 < n and src[pos + 1] == '~' and std.ascii.isAlphanumeric(src[pos + 2])) {
            var end = pos + 3;
            while (end < n and std.ascii.isAlphanumeric(src[end])) end += 1;
            return end;
        }
        if (pos + 1 < n and (cursor.isDigit(src[pos + 1]) or src[pos + 1] == '*')) return pos + 2;
        if (pos + 1 < n and (byte_cc[src[pos + 1]] & cc_ident_start) != 0) {
            var end = pos + 2;
            while (end < n and (byte_cc[src[end]] & cc_ident_cont) != 0) end += 1;
            if (end < n and src[end] == '%') return end + 1;
        }
        return 0;
    }
    if (pos + 1 >= n or (byte_cc[src[pos + 1]] & start_cc) == 0) return 0;
    var end = pos + 2;
    while (end < n and (byte_cc[src[end]] & cont_cc) != 0) end += 1;
    return matchCloseByte(src, end, close_byte);
}

fn isWordSpace(c: u8) bool {
    return c == ' ' or c == '\t' or c == '\r' or c == '\n';
}

fn matchPrefix(src: []const u8, pos: usize, pat: []const u8, fold: bool) bool {
    if (src.len - pos < pat.len) return false;
    if (!fold) return std.mem.startsWith(u8, src[pos..], pat);
    return std.ascii.eqlIgnoreCase(src[pos .. pos + pat.len], pat);
}

fn applyTrans(mode: u8, stack: *[32]u8, sp: *usize, tr: ModalTrans) u8 {
    return switch (tr.op) {
        .set => tr.mode,
        .push => blk: {
            if (sp.* < stack.len) {
                stack[sp.*] = if (tr.ret_mode == 0xff) mode else tr.ret_mode;
                sp.* += 1;
            }
            break :blk tr.mode;
        },
        .pop => blk: {
            if (sp.* > 0) {
                sp.* -= 1;
                break :blk stack[sp.*];
            }
            break :blk tr.mode;
        },
        .reset => blk: {
            sp.* = 0;
            break :blk tr.mode;
        },
        .reset_if_empty => if (sp.* == 0) tr.mode else mode,
        .stay, .pop_reconsume => mode,
    };
}

fn lookupWordTrans(w: []const u8, list: []const WordTrans) ?ModalTrans {
    for (list) |wt| {
        if (std.ascii.eqlIgnoreCase(w, wt.word)) return wt.trans;
    }
    return null;
}

fn scanTexDigits(src: []const u8, pos: usize) usize {
    const n = src.len;
    var i = pos;
    while (i < n and cursor.isDigit(src[i])) i += 1;
    if (i + 1 < n and src[i] == '.' and cursor.isDigit(src[i + 1])) {
        i += 1;
        while (i < n and cursor.isDigit(src[i])) i += 1;
    }
    return i;
}

fn scanTOMLNumber(src: []const u8, pos: usize, signed: bool) ?usize {
    const n = src.len;
    var i = pos;
    if (signed and i < n and (src[i] == '+' or src[i] == '-')) {
        if (i + 1 >= n or !cursor.isDigit(src[i + 1])) return null;
        i += 1;
    }
    while (i < n and (cursor.isDigit(src[i]) or src[i] == '.' or src[i] == '_' or src[i] == 'e' or src[i] == 'E')) i += 1;
    while (i < n and (cursor.isDigit(src[i]) or src[i] == '.' or src[i] == '_' or src[i] == '-' or src[i] == ':' or src[i] == 'T' or src[i] == 'Z' or src[i] == '+' or src[i] == 'x' or src[i] == 'o' or src[i] == 'b' or std.ascii.isHex(src[i]))) {
        i += 1;
    }
    return i;
}

const RuleMatch = struct {
    next: usize,
    trans: ModalTrans,
};

fn execRule(
    src: []const u8,
    pos: usize,
    line_start: bool,
    cr: *const CompiledRule,
    tables: []const WordTable,
    e: *Emitter,
) ?RuleMatch {
    const rs = cr.spec;
    const n = src.len;

    if ((rs.flags & f_at_line_start) != 0 and !line_start) return null;
    if ((rs.flags & f_line_start_or_space) != 0 and !line_start and !isWordSpace(src[pos - 1])) return null;
    if (rs.prev_not != 0 and pos > 0 and (byte_cc[src[pos - 1]] & rs.prev_not) != 0) return null;
    if (rs.boundary_bytes.len > 0 and pos > 0 and !cr.boundary_mask[src[pos - 1]]) return null;

    switch (rs.kind) {
        .lit => {
            const fold = (rs.flags & f_case_insensitive) != 0;
            for (rs.lits) |lit| {
                if (matchPrefix(src, pos, lit, fold)) {
                    const end = pos + lit.len;
                    if ((rs.flags & f_require_space_after) != 0 and end < n and !isWordSpace(src[end])) {
                        continue;
                    }
                    if (rs.emit != .plain) e.emit(pos, end, rs.emit);
                    return .{ .next = end, .trans = rs.trans };
                }
            }
            return null;
        },
        .comment_eol => {
            const fold = (rs.flags & f_case_insensitive) != 0;
            const req_space = (rs.flags & f_require_space_or_eof) != 0;
            for (rs.lits) |lit| {
                if (matchPrefix(src, pos, lit, fold)) {
                    const after = pos + lit.len;
                    if (req_space and after < n and !isWordSpace(src[after])) continue;
                    const end = if (std.mem.indexOfScalarPos(u8, src, after, '\n')) |nl| nl else n;
                    if ((rs.flags & f_emit_todo) != 0) {
                        cursor.emitCommentWithTodo(src, pos, end, e);
                    } else {
                        e.emit(pos, end, .comment);
                    }
                    return .{ .next = end, .trans = rs.trans };
                }
            }
            return null;
        },
        .comment_block => {
            if (!std.mem.startsWith(u8, src[pos..], rs.open)) return null;
            var cur = cursor.Cursor.init(src, pos + rs.open.len);
            if ((rs.flags & f_nested) != 0) {
                cur.scanNestedComment(rs.open, rs.close);
            } else {
                _ = cur.scanUntil(rs.close);
            }
            if ((rs.flags & f_emit_todo) != 0) {
                cursor.emitCommentWithTodo(src, pos, cur.pos, e);
            } else {
                e.emit(pos, cur.pos, .comment);
            }
            return .{ .next = cur.pos, .trans = rs.trans };
        },
        .quoted => {
            const q = rs.quote_byte;
            if ((rs.flags & f_to_eol) != 0) {
                var end = if (std.mem.indexOfScalarPos(u8, src, pos + 1, '\n')) |nl| nl else n;
                if ((rs.flags & f_req_nonempty_unclose) != 0) {
                    if (std.mem.indexOfScalar(u8, src[pos + 1 .. end], q)) |cidx| {
                        end = pos + 1 + cidx + 1;
                    } else if (pos + 1 >= end) {
                        return null;
                    }
                }
                e.emit(pos, end, rs.emit);
                return .{ .next = end, .trans = rs.trans };
            }
            const multiline = (rs.flags & f_multiline) != 0;
            const raw = (rs.flags & f_raw) != 0;
            if ((rs.flags & f_triple) != 0) {
                if (pos + 2 >= n or src[pos + 1] != q or src[pos + 2] != q) return null;
                const end = shared.scanStringKind(src, pos, pos + 3, src[pos .. pos + 3], true, true, false, false, rs.emit, e);
                return .{ .next = end, .trans = rs.trans };
            }
            if ((rs.flags & (f_escapes | f_doubled_quote | f_lookahead_colon_prop)) == 0) {
                var cur = cursor.Cursor.init(src, pos);
                cur.scanQuoted(q, multiline, raw);
                if (rs.emit != .plain) e.emit(pos, cur.pos, rs.emit);
                return .{ .next = cur.pos, .trans = rs.trans };
            }
            var kind = rs.emit;
            if ((rs.flags & f_lookahead_colon_prop) != 0) {
                var cur = cursor.Cursor.init(src, pos);
                cur.scanQuoted(q, multiline, raw);
                var k = cur.pos;
                while (k < n and (src[k] == ' ' or src[k] == '\t')) k += 1;
                if (k < n and src[k] == ':') kind = .property;
            }
            const end = shared.scanStringKind(
                src,
                pos,
                pos + 1,
                src[pos .. pos + 1],
                multiline,
                raw,
                (rs.flags & f_escapes) != 0,
                (rs.flags & f_doubled_quote) != 0,
                kind,
                e,
            );
            return .{ .next = end, .trans = rs.trans };
        },
        .balanced => {
            if (!std.mem.startsWith(u8, src[pos..], rs.open)) return null;
            var cur = cursor.Cursor.init(src, pos + rs.open.len);
            _ = cur.scanBalanced(rs.open[rs.open.len - 1], rs.close_byte, false);
            if (rs.emit != .plain) e.emit(pos, cur.pos, rs.emit);
            return .{ .next = cur.pos, .trans = rs.trans };
        },
        .prefixed => {
            const end = scanPrefixedBody(src, pos, rs.start_cc, rs.cont_cc, rs.close_byte, rs.flags);
            if (end == 0) return null;
            if (rs.suffix_colon_kind != .plain and end < n and src[end] == ':') {
                e.emit(pos, end + 1, rs.suffix_colon_kind);
                return .{ .next = end + 1, .trans = rs.suffix_colon_trans };
            }
            const body = src[pos + 1 .. end];
            var tr = rs.trans;
            var kind = rs.emit;
            if (rs.table_idx >= 0) {
                const k = tables[@intCast(rs.table_idx)].lookup(body);
                if (k != .plain) {
                    kind = k;
                    if (lookupWordTrans(body, rs.word_trans)) |wt| tr = wt;
                }
            } else if ((rs.flags & f_hex_color_check) != 0 and isHexColor(body)) {
                kind = .number;
            }
            if (kind != .plain) e.emit(pos, end, kind);
            return .{ .next = end, .trans = tr };
        },
        .word => {
            var end = pos;
            var val_end: usize = undefined;
            if ((rs.flags & f_bareword) != 0) {
                while (end < n and !cr.stop_mask[src[end]]) end += 1;
                if (end == pos) return null;
                val_end = end;
            } else if ((rs.flags & f_to_eol) != 0) {
                const req_delim = (rs.flags & f_require_delim) != 0;
                var found_delim = false;
                while (end < n and src[end] != '\n') {
                    if (req_delim and cr.delim_mask[src[end]]) {
                        found_delim = true;
                        break;
                    }
                    end += 1;
                }
                if (req_delim and (!found_delim or end == pos)) return null;
                var ve = end;
                if ((rs.flags & f_trim_right) != 0) {
                    while (ve > pos and (src[ve - 1] == ' ' or src[ve - 1] == '\t' or src[ve - 1] == '\r')) ve -= 1;
                    if (ve == pos) return null;
                }
                val_end = ve;
            } else {
                end += 1;
                while (end < n and (byte_cc[src[end]] & rs.cont_cc) != 0) end += 1;
                val_end = end;
            }

            if (rs.suffix_colon_kind != .plain and end < n and src[end] == ':') {
                e.emit(pos, end + 1, rs.suffix_colon_kind);
                return .{ .next = end + 1, .trans = rs.suffix_colon_trans };
            }
            if (rs.lookahead_colon_kind != .plain) {
                var k = end;
                while (k < n and (src[k] == ' ' or src[k] == '\t')) k += 1;
                if (k < n and src[k] == ':' and (k + 1 >= n or src[k + 1] != ':')) {
                    e.emit(pos, val_end, rs.lookahead_colon_kind);
                    return .{ .next = end, .trans = rs.trans };
                }
            }

            const w = src[pos..val_end];
            var tr = rs.trans;
            if (rs.table_idx >= 0) {
                const k = tables[@intCast(rs.table_idx)].lookup(w);
                if (k != .plain) {
                    var matched = true;
                    if (rs.delim_bytes.len > 0) {
                        var p = end;
                        while (p < n and (src[p] == ' ' or src[p] == '\t')) p += 1;
                        matched = p == n or cr.delim_mask[src[p]];
                    }
                    if (matched) {
                        e.emit(pos, val_end, k);
                        if (lookupWordTrans(w, rs.word_trans)) |wt| tr = wt;
                        return .{ .next = end, .trans = tr };
                    }
                }
                if ((rs.flags & f_require_table_hit) != 0) return null;
            }

            if ((rs.flags & f_call_paren_no_space) != 0 and end < n and src[end] == '(') {
                e.emit(pos, val_end, .func);
                return .{ .next = end, .trans = tr };
            }
            if ((rs.flags & f_call_paren_spaces) != 0 and cursor.hasCallParen(src, end)) {
                e.emit(pos, val_end, .func);
                return .{ .next = end, .trans = tr };
            }

            if ((rs.flags & f_strict_num) != 0) {
                if (shared.looksLikeNumber(w)) {
                    e.emit(pos, val_end, .number);
                } else if (rs.fallback_kind != .plain) {
                    e.emit(pos, end, rs.fallback_kind);
                }
            } else if (rs.fallback_kind != .plain) {
                e.emit(pos, val_end, rs.fallback_kind);
            }
            return .{ .next = end, .trans = tr };
        },
        .number => {
            var end = pos;
            switch (rs.num_style) {
                .standard => {
                    end = cursor.scanNumber(src, pos);
                    if (rs.units.len > 0) {
                        if (cr.unit_single_pct and end < n and src[end] == '%') {
                            end += 1;
                        } else {
                            for (rs.units) |u| {
                                if (std.mem.startsWith(u8, src[end..], u) and (end + u.len >= n or !shared.isHyphenIdentCont(src[end + u.len]))) {
                                    end += u.len;
                                    break;
                                }
                            }
                        }
                    }
                },
                .simple_float => end = scanTexDigits(src, pos),
                .toml_num => end = scanTOMLNumber(src, pos, (rs.flags & f_signed) != 0) orelse return null,
                .json_num => {
                    if (src[end] == '-') end += 1;
                    while (end < n and shared.isHexOrNumByte(src[end])) end += 1;
                    const kind: TokenKind = if (end > pos + 1 or cursor.isDigit(src[pos])) .number else .operator;
                    e.emit(pos, end, kind);
                    return .{ .next = end, .trans = rs.trans };
                },
                .css_num => {
                    if (src[end] == '.') {
                        if (end + 1 >= n or !cursor.isDigit(src[end + 1])) return null;
                        end += 1;
                    }
                    while (end < n and (cursor.isDigit(src[end]) or src[end] == '.')) end += 1;
                    while (end < n and ((src[end] >= 'a' and src[end] <= 'z') or src[end] == '%')) end += 1;
                },
                .asm_dollar_num => {
                    if (pos + 1 < n and cursor.isDigit(src[pos + 1])) {
                        end = cursor.scanNumber(src, pos + 1);
                    } else if (pos + 1 < n and std.ascii.isHex(src[pos + 1])) {
                        end = pos + 2;
                        while (end < n and std.ascii.isHex(src[end])) end += 1;
                    } else {
                        return null;
                    }
                },
            }
            e.emit(pos, end, .number);
            return .{ .next = end, .trans = rs.trans };
        },
        .span_to_eol => {
            if (!std.mem.startsWith(u8, src[pos..], rs.open)) return null;
            var j = pos + rs.open.len;
            if ((rs.flags & f_repeat_prefix) != 0 and rs.open.len == 1) {
                const b = rs.open[0];
                while (j < n and src[j] == b) j += 1;
            }
            if ((rs.flags & f_require_space_after) != 0 and (j >= n or (src[j] != ' ' and src[j] != '\t'))) return null;
            var end = j;
            while (end < n and src[end] != '\n' and !cr.stop_mask[src[end]]) end += 1;
            if ((rs.flags & f_trim_right) != 0) {
                while (end > pos and (src[end - 1] == ' ' or src[end - 1] == '\t')) end -= 1;
            }
            e.emit(pos, end, rs.emit);
            return .{ .next = end, .trans = rs.trans };
        },
    }
}

fn scanModal(
    src: []const u8,
    tables: []const WordTable,
    rules: []const CompiledRule,
    modes: []const CompiledMode,
    e: *Emitter,
) void {
    const n = src.len;
    if (n == 0) return;
    var stack: [32]u8 = undefined;
    var sp: usize = 0;
    var mode: u8 = 0;
    var i: usize = 0;
    var line_start = true;

    while (i < n and !e.stopped()) {
        const ch = src[i];
        const m = &modes[mode];
        var mask = m.dispatch[ch];
        var matched = false;
        while (mask != 0) {
            const r_idx = @ctz(mask);
            mask &= mask - 1;
            if (execRule(src, i, line_start, &rules[m.rule_idx[r_idx]], tables, e)) |res| {
                line_start = res.next > i and src[res.next - 1] == '\n';
                mode = applyTrans(mode, &stack, &sp, res.trans);
                i = res.next;
                matched = true;
                break;
            }
        }
        if (matched) continue;
        if (m.spec.default_trans.op == .pop_reconsume and sp > 0) {
            sp -= 1;
            mode = stack[sp];
            continue;
        }
        if (ch == '\n') {
            i += 1;
            line_start = true;
            mode = applyTrans(mode, &stack, &sp, m.spec.newline_trans);
            continue;
        }
        if (m.spec.skip_spaces and (ch == ' ' or ch == '\t' or ch == '\r')) {
            i += 1;
            continue;
        }
        if (m.spec.default_kind != .plain) e.emit(i, i + 1, m.spec.default_kind);
        i += 1;
        line_start = false;
    }
}
