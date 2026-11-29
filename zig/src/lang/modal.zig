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

pub const BodyClass = enum {
    ident,
    hyphen_ident,
    css_dot_ident,
    ascii_alpha,
    ascii_alnum,
    ps_var,
    ps_var_ident,
    dot_ident,
    non_space,
    next_rune,
    bat_percent,
};

pub const WordClass = enum {
    ident,
    hyphen_ident,
    css_ident,
    bareword,
    toml_key,
    to_eol,
};

pub const PrevNot = enum {
    none,
    ident_cont,
    hyphen_ident_cont,
};

pub const NumStyle = enum {
    standard,
    simple_float,
    toml_num,
    toml_signed_num,
    json_num,
    css_num,
    asm_dollar_num,
};

pub const WordFallback = enum {
    none,
    emit,
    strict_number,
    strict_number_or_string,
};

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
    word_class: WordClass = .ident,
    body_class: BodyClass = .ident,
    prev_not: PrevNot = .none,
    num_style: NumStyle = .standard,
    fallback: WordFallback = .none,
    quote_byte: u8 = 0,
    close_byte: u8 = 0,
    at_line_start: bool = false,
    line_start_or_space: bool = false,
    require_space_or_eof: bool = false,
    prev_boundary: bool = false,
    case_insensitive: bool = false,
    emit_todo: bool = false,
    nested: bool = false,
    multiline: bool = false,
    raw: bool = false,
    escapes: bool = false,
    emit_escapes: bool = false,
    doubled_quote: bool = false,
    triple: bool = false,
    to_eol: bool = false,
    req_non_empty_unclose: bool = false,
    lookahead_colon_prop: bool = false,
    handle_quotes: bool = false,
    hex_color_check: bool = false,
    require_delim: bool = false,
    require_table_hit: bool = false,
    trim_right: bool = false,
    suffix_colon_consume: bool = false,
    call_paren_no_space: bool = false,
    call_paren_spaces: bool = false,
    repeat_prefix: bool = false,
    require_space_after: bool = false,
};

pub const ModalModeSpec = struct {
    default_kind: TokenKind = .plain,
    skip_spaces: bool = false,
    newline_trans: ModalTrans = .{},
    default_trans: ModalTrans = .{},
    rules: []const ModalRuleSpec,
};

pub const ModalSpec = struct {
    name: []const u8,
    aliases: []const []const u8 = &.{},
    tables: []const WordTableSpec,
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
    default_kind: TokenKind,
    skip_spaces: bool,
    newline_trans: ModalTrans,
    default_trans: ModalTrans,
    dispatch: [256]u32,
    rules: []const CompiledRule,
};

fn makeByteMask(bytes: []const u8) [256]bool {
    var m: [256]bool = @splat(false);
    for (bytes) |b| m[b] = true;
    return m;
}

fn setLitLead(m: *[256]u32, bit: u32, first: u8, fold: bool) void {
    if (fold and std.ascii.isAlphabetic(first)) {
        m[first | 32] |= bit;
        m[first & ~@as(u8, 32)] |= bit;
    } else {
        m[first] |= bit;
    }
}

fn compileMode(comptime ms: ModalModeSpec) CompiledMode {
    var dispatch: [256]u32 = @splat(0);
    var rules: [ms.rules.len]CompiledRule = undefined;
    for (ms.rules, 0..) |rs, ri| {
        const boundary_mask = makeByteMask(rs.boundary_bytes);
        const delim_mask = makeByteMask(rs.delim_bytes);
        const stop_mask = makeByteMask(rs.stop_bytes);
        var unit_single_pct = false;
        for (rs.units) |u| {
            if (std.mem.eql(u8, u, "%")) unit_single_pct = true;
        }
        const bit = @as(u32, 1) << @intCast(ri);
        switch (rs.kind) {
            .lit, .comment_eol => {
                for (rs.lits) |lit| {
                    if (lit.len > 0) setLitLead(&dispatch, bit, lit[0], rs.case_insensitive);
                }
                if (rs.kind == .lit and rs.lits.len == 0) {
                    for (&dispatch) |*d| d.* |= bit;
                }
            },
            .comment_block, .balanced, .span_to_eol => {
                if (rs.open.len > 0) dispatch[rs.open[0]] |= bit;
            },
            .quoted, .prefixed => dispatch[rs.quote_byte] |= bit,
            .word => switch (rs.word_class) {
                .ident, .hyphen_ident => {
                    for (0..256) |b| {
                        if (cursor.isIdentStart(@intCast(b))) dispatch[b] |= bit;
                    }
                },
                .css_ident => {
                    for (0..256) |b| {
                        if (cursor.isIdentStart(@intCast(b)) or b == '-') dispatch[b] |= bit;
                    }
                },
                .toml_key => {
                    for (0..256) |b| {
                        if (cursor.isIdentStart(@intCast(b)) or cursor.isDigit(@intCast(b))) dispatch[b] |= bit;
                    }
                },
                .bareword, .to_eol => {
                    for (0..256) |b| {
                        if (!stop_mask[b]) dispatch[b] |= bit;
                    }
                },
            },
            .number => {
                for ('0'..'9' + 1) |b| dispatch[b] |= bit;
                switch (rs.num_style) {
                    .toml_signed_num => {
                        dispatch['+'] |= bit;
                        dispatch['-'] |= bit;
                    },
                    .json_num => dispatch['-'] |= bit,
                    .css_num => dispatch['.'] |= bit,
                    .asm_dollar_num => dispatch['$'] |= bit,
                    else => {},
                }
            },
        }
        rules[ri] = .{
            .spec = rs,
            .boundary_mask = boundary_mask,
            .delim_mask = delim_mask,
            .stop_mask = stop_mask,
            .unit_single_pct = unit_single_pct,
        };
    }
    const frozen = rules;
    return .{
        .default_kind = ms.default_kind,
        .skip_spaces = ms.skip_spaces,
        .newline_trans = ms.newline_trans,
        .default_trans = ms.default_trans,
        .dispatch = dispatch,
        .rules = &frozen,
    };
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

    const compiled_modes: [spec.modes.len]CompiledMode = comptime blk: {
        var m: [spec.modes.len]CompiledMode = undefined;
        for (spec.modes, 0..) |ms, i| {
            m[i] = compileMode(ms);
        }
        break :blk m;
    };

    const S = struct {
        const tables = compiled_tables;
        const modes = compiled_modes;

        fn scan(src: []const u8, e: *Emitter) void {
            scanModal(src, &tables, &modes, e);
        }
    };

    return Grammar.init(spec.name, &S.scan, spec.aliases);
}

inline fn isWordSpace(c: u8) bool {
    return c == ' ' or c == '\t' or c == '\r' or c == '\n';
}

inline fn isPsVarCont(c: u8) bool {
    return std.ascii.isAlphanumeric(c) or c == '_' or c == ':';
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

fn scanPrefixedBody(src: []const u8, pos: usize, bc: BodyClass, close_byte: u8) usize {
    const n = src.len;
    switch (bc) {
        .next_rune => return if (pos + 1 < n) shared.nextRuneEnd(src, pos + 1) else 0,
        .bat_percent => {
            if (pos + 2 < n and src[pos + 1] == '%' and std.ascii.isAlphabetic(src[pos + 2])) return pos + 3;
            if (pos + 2 < n and src[pos + 1] == '~' and std.ascii.isAlphanumeric(src[pos + 2])) {
                var end = pos + 3;
                while (end < n and std.ascii.isAlphanumeric(src[end])) end += 1;
                return end;
            }
            if (pos + 1 < n and (cursor.isDigit(src[pos + 1]) or src[pos + 1] == '*')) return pos + 2;
            if (pos + 1 < n and cursor.isIdentStart(src[pos + 1])) {
                var end = pos + 2;
                while (end < n and cursor.isIdentCont(src[end])) end += 1;
                if (end < n and src[end] == '%') return end + 1;
            }
            return 0;
        },
        .ident => {
            if (pos + 1 >= n or !cursor.isIdentStart(src[pos + 1])) return 0;
            var end = pos + 2;
            while (end < n and cursor.isIdentCont(src[end])) end += 1;
            return matchCloseByte(src, end, close_byte);
        },
        .hyphen_ident => {
            if (pos + 1 >= n or !cursor.isIdentStart(src[pos + 1])) return 0;
            var end = pos + 2;
            while (end < n and shared.isHyphenIdentCont(src[end])) end += 1;
            return matchCloseByte(src, end, close_byte);
        },
        .css_dot_ident => {
            if (pos + 1 >= n or (!cursor.isIdentStart(src[pos + 1]) and src[pos + 1] != '-')) return 0;
            var end = pos + 2;
            while (end < n and shared.isHyphenIdentCont(src[end])) end += 1;
            return end;
        },
        .ascii_alpha => {
            if (pos + 1 >= n or !std.ascii.isAlphabetic(src[pos + 1])) return 0;
            var end = pos + 2;
            while (end < n and std.ascii.isAlphabetic(src[end])) end += 1;
            return end;
        },
        .ascii_alnum => {
            if (pos + 1 >= n or !std.ascii.isAlphanumeric(src[pos + 1])) return 0;
            var end = pos + 2;
            while (end < n and std.ascii.isAlphanumeric(src[end])) end += 1;
            return end;
        },
        .ps_var => {
            if (pos + 1 >= n or !isPsVarCont(src[pos + 1])) return 0;
            var end = pos + 2;
            while (end < n and isPsVarCont(src[end])) end += 1;
            return end;
        },
        .ps_var_ident => {
            if (pos + 1 >= n or !cursor.isIdentStart(src[pos + 1])) return 0;
            var end = pos + 2;
            while (end < n and isPsVarCont(src[end])) end += 1;
            return end;
        },
        .dot_ident => {
            if (pos + 1 >= n or !cursor.isIdentStart(src[pos + 1])) return 0;
            var end = pos + 2;
            while (end < n and (cursor.isIdentCont(src[end]) or src[end] == '.')) end += 1;
            return end;
        },
        .non_space => {
            if (pos + 1 >= n or isWordSpace(src[pos + 1])) return 0;
            var end = pos + 2;
            while (end < n and !isWordSpace(src[end])) end += 1;
            return end;
        },
    }
}

fn matchPrefix(src: []const u8, pos: usize, pat: []const u8, fold: bool) bool {
    if (src.len - pos < pat.len) return false;
    return if (!fold) std.mem.startsWith(u8, src[pos..], pat) else std.ascii.eqlIgnoreCase(src[pos .. pos + pat.len], pat);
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

fn scanTomlNumber(src: []const u8, pos: usize, signed: bool) ?usize {
    const n = src.len;
    if (signed) {
        if (pos + 1 >= n or !cursor.isDigit(src[pos + 1])) return null;
        var i = pos + 2;
        while (i < n and (cursor.isDigit(src[i]) or src[i] == '.' or src[i] == '_' or src[i] == 'e' or src[i] == 'E')) i += 1;
        return i;
    }
    var i = pos;
    while (i < n and (std.ascii.isHex(src[i]) or src[i] == '.' or src[i] == '_' or src[i] == '-' or
        src[i] == ':' or src[i] == 'T' or src[i] == 'Z' or src[i] == '+' or src[i] == 'x' or src[i] == 'o' or src[i] == 'b'))
    {
        i += 1;
    }
    return i;
}

const RuleMatch = struct { next: usize, trans: ModalTrans };

fn execRule(
    src: []const u8,
    pos: usize,
    line_start: bool,
    cr: *const CompiledRule,
    tables: []const WordTable,
    e: *Emitter,
) ?RuleMatch {
    const n = src.len;
    const rs = cr.spec;

    if (rs.at_line_start and !line_start) return null;
    if (rs.line_start_or_space and !line_start and pos + 1 < n and !isWordSpace(src[pos + 1])) return null;
    if (rs.prev_boundary and pos > 0 and !cr.boundary_mask[src[pos - 1]]) return null;
    switch (rs.prev_not) {
        .none => {},
        .ident_cont => if (pos > 0 and cursor.isIdentCont(src[pos - 1])) return null,
        .hyphen_ident_cont => if (pos > 0 and shared.isHyphenIdentCont(src[pos - 1])) return null,
    }

    switch (rs.kind) {
        .lit => {
            for (rs.lits) |lit| {
                if (matchPrefix(src, pos, lit, rs.case_insensitive)) {
                    const end = pos + lit.len;
                    if (rs.emit != .plain) e.emit(pos, end, rs.emit);
                    return .{ .next = end, .trans = rs.trans };
                }
            }
            return null;
        },
        .comment_eol => {
            for (rs.lits) |pat| {
                if (matchPrefix(src, pos, pat, rs.case_insensitive)) {
                    const after = pos + pat.len;
                    if (rs.require_space_or_eof and after < n and !isWordSpace(src[after])) continue;
                    const end = std.mem.indexOfScalarPos(u8, src, after, '\n') orelse n;
                    if (rs.emit_todo) cursor.emitCommentWithTodo(src, pos, end, e) else e.emit(pos, end, .comment);
                    return .{ .next = end, .trans = rs.trans };
                }
            }
            return null;
        },
        .comment_block => {
            if (!std.mem.startsWith(u8, src[pos..], rs.open)) return null;
            var cur = cursor.Cursor.init(src, pos + rs.open.len);
            if (rs.nested) cur.scanNestedComment(rs.open, rs.close) else _ = cur.scanUntil(rs.close);
            if (rs.emit_todo) cursor.emitCommentWithTodo(src, pos, cur.pos, e) else e.emit(pos, cur.pos, .comment);
            return .{ .next = cur.pos, .trans = rs.trans };
        },
        .quoted => {
            const q = rs.quote_byte;
            if (rs.to_eol) {
                var end = std.mem.indexOfScalarPos(u8, src, pos + 1, '\n') orelse n;
                if (rs.req_non_empty_unclose) {
                    if (std.mem.indexOfScalar(u8, src[pos + 1 .. end], q)) |close_idx| {
                        end = pos + 1 + close_idx + 1;
                    } else if (pos + 1 >= end) {
                        return null;
                    }
                }
                e.emit(pos, end, rs.emit);
                return .{ .next = end, .trans = rs.trans };
            }
            if (rs.triple) {
                if (pos + 2 >= n or src[pos + 1] != q or src[pos + 2] != q) return null;
                const end = shared.scanStringKind(src, pos, pos + 3, src[pos .. pos + 3], true, true, false, false, rs.emit, e);
                return .{ .next = end, .trans = rs.trans };
            }
            if (!rs.emit_escapes and !rs.doubled_quote and !rs.lookahead_colon_prop) {
                var cur = cursor.Cursor.init(src, pos);
                cur.scanQuoted(q, rs.multiline, rs.raw);
                if (rs.emit != .plain) e.emit(pos, cur.pos, rs.emit);
                return .{ .next = cur.pos, .trans = rs.trans };
            }
            var kind = rs.emit;
            if (rs.lookahead_colon_prop) {
                var cur = cursor.Cursor.init(src, pos);
                cur.scanQuoted(q, rs.multiline, rs.raw);
                var k = cur.pos;
                while (k < n and (src[k] == ' ' or src[k] == '\t')) k += 1;
                if (k < n and src[k] == ':') kind = .property;
            }
            const end = shared.scanStringKind(src, pos, pos + 1, src[pos .. pos + 1], rs.multiline, rs.raw, rs.escapes, rs.doubled_quote, kind, e);
            return .{ .next = end, .trans = rs.trans };
        },
        .balanced => {
            if (!std.mem.startsWith(u8, src[pos..], rs.open)) return null;
            const open_b = rs.open[rs.open.len - 1];
            var cur = cursor.Cursor.init(src, pos + rs.open.len);
            _ = cur.scanBalanced(open_b, rs.close_byte, rs.handle_quotes);
            if (rs.emit != .plain) e.emit(pos, cur.pos, rs.emit);
            return .{ .next = cur.pos, .trans = rs.trans };
        },
        .prefixed => {
            const end = scanPrefixedBody(src, pos, rs.body_class, rs.close_byte);
            if (end == 0) return null;
            if (rs.suffix_colon_consume and end < n and src[end] == ':') {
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
            } else if (rs.hex_color_check and isHexColor(body)) {
                kind = .number;
            }
            if (kind != .plain) e.emit(pos, end, kind);
            return .{ .next = end, .trans = tr };
        },
        .word => {
            var end = pos;
            var val_end = pos;
            switch (rs.word_class) {
                .ident => {
                    end += 1;
                    while (end < n and cursor.isIdentCont(src[end])) end += 1;
                    val_end = end;
                },
                .hyphen_ident, .css_ident => {
                    end += 1;
                    while (end < n and shared.isHyphenIdentCont(src[end])) end += 1;
                    val_end = end;
                },
                .toml_key => {
                    end += 1;
                    while (end < n and (cursor.isIdentCont(src[end]) or src[end] == '-')) end += 1;
                    val_end = end;
                },
                .bareword => {
                    while (end < n and !cr.stop_mask[src[end]]) end += 1;
                    if (end == pos) return null;
                    val_end = end;
                },
                .to_eol => {
                    var found_delim = false;
                    while (end < n and src[end] != '\n') {
                        if (rs.require_delim and cr.delim_mask[src[end]]) {
                            found_delim = true;
                            break;
                        }
                        end += 1;
                    }
                    if (rs.require_delim and (!found_delim or end == pos)) return null;
                    val_end = end;
                    if (rs.trim_right) {
                        while (val_end > pos and isWordSpace(src[val_end - 1])) val_end -= 1;
                        if (val_end == pos) return null;
                    }
                },
            }

            if (rs.suffix_colon_consume and end < n and src[end] == ':') {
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
                if (rs.require_table_hit) return null;
            }

            if (rs.call_paren_no_space and end < n and src[end] == '(') {
                e.emit(pos, val_end, .func);
                return .{ .next = end, .trans = tr };
            }
            if (rs.call_paren_spaces and cursor.hasCallParen(src, end)) {
                e.emit(pos, val_end, .func);
                return .{ .next = end, .trans = tr };
            }

            switch (rs.fallback) {
                .none => {},
                .emit => if (rs.fallback_kind != .plain) e.emit(pos, val_end, rs.fallback_kind),
                .strict_number => if (shared.looksLikeNumber(w)) e.emit(pos, val_end, .number),
                .strict_number_or_string => {
                    if (shared.looksLikeNumber(w)) {
                        e.emit(pos, val_end, .number);
                    } else {
                        e.emit(pos, end, .string);
                    }
                },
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
                                if (std.mem.startsWith(u8, src[end..], u) and
                                    (end + u.len >= n or !shared.isHyphenIdentCont(src[end + u.len])))
                                {
                                    end += u.len;
                                    break;
                                }
                            }
                        }
                    }
                },
                .simple_float => end = scanTexDigits(src, pos),
                .toml_num => end = scanTomlNumber(src, pos, false) orelse return null,
                .toml_signed_num => end = scanTomlNumber(src, pos, true) orelse return null,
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
            if (rs.repeat_prefix and rs.open.len == 1) {
                while (j < n and src[j] == rs.open[0]) j += 1;
            }
            if (rs.require_space_after and (j >= n or (src[j] != ' ' and src[j] != '\t'))) return null;
            var end = j;
            while (end < n and src[end] != '\n' and !cr.stop_mask[src[end]]) end += 1;
            if (rs.trim_right) {
                while (end > pos and (src[end - 1] == ' ' or src[end - 1] == '\t')) end -= 1;
            }
            e.emit(pos, end, rs.emit);
            return .{ .next = end, .trans = rs.trans };
        },
    }
}

fn scanModal(src: []const u8, tables: []const WordTable, modes: []const CompiledMode, e: *Emitter) void {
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
            if (execRule(src, i, line_start, &m.rules[r_idx], tables, e)) |res| {
                line_start = res.next > i and src[res.next - 1] == '\n';
                mode = applyTrans(mode, &stack, &sp, res.trans);
                i = res.next;
                matched = true;
                break;
            }
        }
        if (matched) continue;
        if (m.default_trans.op == .pop_reconsume and sp > 0) {
            sp -= 1;
            mode = stack[sp];
            continue;
        }
        if (ch == '\n') {
            i += 1;
            line_start = true;
            mode = applyTrans(mode, &stack, &sp, m.newline_trans);
            continue;
        }
        if (m.skip_spaces and (ch == ' ' or ch == '\t' or ch == '\r')) {
            i += 1;
            continue;
        }
        if (m.default_kind != .plain) {
            e.emit(i, i + 1, m.default_kind);
        }
        i += 1;
        line_start = false;
    }
}
