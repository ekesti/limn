const std = @import("std");
const cursor = @import("../cursor.zig");
const engine = @import("../engine.zig");
const token = @import("../token.zig");
const wordtable = @import("../wordtable.zig");

const Emitter = engine.Emitter;
const Grammar = engine.Grammar;
const TokenKind = token.TokenKind;
const WordGroup = wordtable.WordGroup;
const WordTable = wordtable.WordTable;

pub const InterpolationKind = enum {
    none,
    dollar_brace,
    hash_brace,
    backslash_paren,
};

pub const StringInterpolation = struct {
    kind: InterpolationKind = .none,
    quotes: []const u8 = "",
};

pub const PrefixIdentSpec = struct {
    prefixes: []const u8 = "",
    cont_extra: []const u8 = "",
};

pub const HookFn = *const fn (src: []const u8, pos: usize, line_start: bool, e: *Emitter) usize;

pub const CustomHook = struct {
    lead_bytes: []const u8,
    scan: HookFn,
};

pub const CodeConfig = struct {
    name: []const u8,
    aliases: []const []const u8 = &.{},
    keywords: []const u8 = "",
    types: []const u8 = "",
    constants: []const u8 = "",
    type_after_keywords: []const u8 = "",
    case_insensitive: bool = false,
    line_comments: []const []const u8 = &.{},
    block_comment: [2][]const u8 = .{ "", "" },
    nested_block_comments: bool = false,
    quotes: []const u8 = "",
    multiline_quotes: []const u8 = "",
    raw_quotes: []const u8 = "",
    triple_quotes: bool = false,
    string_escapes: bool = false,
    interpolation: StringInterpolation = .{},
    type_after_arrow: bool = false,
    bang_macros: bool = false,
    ident_start_extra: []const u8 = "",
    ident_cont_extra: []const u8 = "",
    prefix_ident: PrefixIdentSpec = .{},
};

pub fn scanStringDelim(
    src: []const u8,
    start: usize,
    body_pos: usize,
    close_delim: []const u8,
    multiline: bool,
    raw: bool,
    escapes: bool,
    e: *Emitter,
) usize {
    const n = src.len;
    if (raw) {
        if (close_delim.len == 1) {
            const q = close_delim[0];
            if (std.mem.indexOfScalarPos(u8, src, body_pos, q)) |idx| {
                var end = idx + 1;
                if (!multiline) {
                    if (std.mem.indexOfScalar(u8, src[body_pos..idx], '\n')) |nl| {
                        end = body_pos + nl;
                    }
                }
                e.emit(start, end, .string);
                return end;
            }
        } else if (std.mem.indexOfPos(u8, src, body_pos, close_delim)) |idx| {
            const end = idx + close_delim.len;
            e.emit(start, end, .string);
            return end;
        }
        var end = n;
        if (!multiline) {
            if (std.mem.indexOfScalarPos(u8, src, body_pos, '\n')) |nl| {
                end = nl;
            }
        }
        e.emit(start, end, .string);
        return end;
    }

    var i = body_pos;
    var seg_start = start;
    while (i < n) {
        const ch = src[i];
        if (ch == '\n' and !multiline) {
            e.emit(seg_start, i, .string);
            return i;
        }
        if (close_delim.len == 1) {
            if (ch == close_delim[0]) {
                i += 1;
                e.emit(seg_start, i, .string);
                return i;
            }
        } else if (n - i >= close_delim.len and std.mem.eql(u8, src[i .. i + close_delim.len], close_delim)) {
            i += close_delim.len;
            e.emit(seg_start, i, .string);
            return i;
        }
        if (ch == '\\') {
            const esc_end = cursor.scanEscape(src, i);
            if (escapes) {
                if (i > seg_start) e.emit(seg_start, i, .string);
                e.emit(i, esc_end, .escape);
                seg_start = esc_end;
            }
            i = esc_end;
            continue;
        }
        i += 1;
    }
    e.emit(seg_start, n, .string);
    return n;
}

fn tryPrefixIdent(src: []const u8, pos: usize, has_extra: bool, extra: *const [256]bool, kind: TokenKind, e: *Emitter) usize {
    const n = src.len;
    if (pos + 1 >= n or !cursor.isIdentStart(src[pos + 1])) return 0;
    var end = pos + 2;
    if (has_extra) {
        while (end < n and (cursor.isIdentCont(src[end]) or extra[src[end]])) end += 1;
    } else {
        while (end < n and cursor.isIdentCont(src[end])) end += 1;
    }
    e.emit(pos, end, kind);
    return end;
}

const cc_other: u8 = 0;
const cc_space: u8 = 1;
const cc_ident: u8 = 2;
const cc_digit: u8 = 3;
const cc_punct: u8 = 4;
const cc_oper: u8 = 5;
const cc_quote: u8 = 6;
const cc_dot: u8 = 7;
const cc_rule: u8 = 8;

const cf_ident_start: u8 = 1 << 0;
const cf_ident_cont: u8 = 1 << 1;
const cf_custom: u8 = 1 << 2;
const cf_prefix_ident: u8 = 1 << 3;
const cf_punct: u8 = 1 << 4;
const cf_oper: u8 = 1 << 5;
const cf_line_comment: u8 = 1 << 6;
const cf_block_comment: u8 = 1 << 7;

const qf_quote: u8 = 1 << 0;
const qf_multi: u8 = 1 << 1;
const qf_raw: u8 = 1 << 2;
const qf_interp: u8 = 1 << 3;

const ModeKind = enum {
    root,
    after_dot,
    type_expect,
    interp_expr,
    interp_nested,
    interp_str,
};

const CodeMode = struct {
    kind: ModeKind = .root,
    quote: u8 = 0,
    triple: bool = false,
    multiline: bool = false,
};

const ScanState = struct {
    src: []const u8,
    i: usize = 0,
    sp: usize = 0,
    mode: CodeMode = .{},
    stack: [32]CodeMode = @splat(CodeMode{}),
    line_start: bool = true,
    e: *Emitter,

    fn pushMode(self: *ScanState, next: CodeMode) void {
        if (self.sp + 1 < self.stack.len) {
            self.sp += 1;
            self.mode = next;
            self.stack[self.sp] = next;
        }
    }

    fn popMode(self: *ScanState) void {
        if (self.sp > 0) self.sp -= 1;
        self.mode = self.stack[self.sp];
    }
};

fn buildSpecWordTable(comptime cfg: CodeConfig) WordTable {
    var groups: []const WordGroup = &.{};
    if (cfg.keywords.len > 0) groups = groups ++ &[_]WordGroup{.{ .kind = .keyword, .words = cfg.keywords }};
    if (cfg.types.len > 0) groups = groups ++ &[_]WordGroup{.{ .kind = .type, .words = cfg.types }};
    if (cfg.constants.len > 0) groups = groups ++ &[_]WordGroup{.{ .kind = .constant, .words = cfg.constants }};
    return WordTable.initComptime(cfg.case_insensitive, groups);
}

fn buildTypeAfterTable(comptime cfg: CodeConfig) WordTable {
    if (cfg.type_after_keywords.len == 0) return WordTable.empty;
    return WordTable.initComptime(cfg.case_insensitive, &.{.{
        .kind = .keyword,
        .words = cfg.type_after_keywords,
    }});
}

fn CompiledTables(comptime hook_count: usize) type {
    return struct {
        words: WordTable,
        has_type_after: bool,
        type_after_words: WordTable,
        hook_masks: [hook_count][256]bool,
        has_prefix_cont: bool,
        prefix_cont: [256]bool,
        dispatch: [256]u8,
        char_flags: [256]u8,
        quote_flags: [256]u8,
    };
}

fn compileTables(comptime cfg: CodeConfig, comptime hooks: []const CustomHook) CompiledTables(hooks.len) {
    @setEvalBranchQuota(500_000);
    var t: CompiledTables(hooks.len) = .{
        .words = buildSpecWordTable(cfg),
        .has_type_after = cfg.type_after_keywords.len > 0,
        .type_after_words = buildTypeAfterTable(cfg),
        .hook_masks = @splat(@splat(false)),
        .has_prefix_cont = cfg.prefix_ident.cont_extra.len > 0,
        .prefix_cont = @splat(false),
        .dispatch = @splat(cc_other),
        .char_flags = @splat(0),
        .quote_flags = @splat(0),
    };

    var start_extra: [256]bool = @splat(false);
    for (cfg.ident_start_extra) |b| start_extra[b] = true;
    var cont_extra: [256]bool = @splat(false);
    for (cfg.ident_cont_extra) |b| cont_extra[b] = true;

    for (0..256) |b| {
        const ch: u8 = @intCast(b);
        if (cursor.isIdentStart(ch) or start_extra[b]) {
            t.char_flags[b] |= cf_ident_start;
            t.dispatch[b] = cc_ident;
        } else if (cursor.isDigit(ch)) {
            t.dispatch[b] = cc_digit;
        }
        if (cursor.isIdentCont(ch) or start_extra[b] or cont_extra[b]) {
            t.char_flags[b] |= cf_ident_cont;
        }
    }

    for (" \t\n\r") |b| t.dispatch[b] = cc_space;
    for ("{}()[].,;:") |b| {
        t.char_flags[b] |= cf_punct;
        if (t.dispatch[b] == cc_other) t.dispatch[b] = cc_punct;
    }
    for ("+-*/%&|^~!=<>?") |b| {
        t.char_flags[b] |= cf_oper;
        if (t.dispatch[b] == cc_other) t.dispatch[b] = cc_oper;
    }
    for (cfg.prefix_ident.cont_extra) |b| t.prefix_cont[b] = true;
    for (cfg.multiline_quotes) |q| t.quote_flags[q] |= qf_multi;
    for (cfg.raw_quotes) |q| t.quote_flags[q] |= qf_raw;

    var is_rule: [256]bool = @splat(false);
    for (cfg.quotes) |q| {
        t.quote_flags[q] |= qf_quote;
        is_rule[q] = true;
    }
    if (cfg.interpolation.kind != .none) {
        for (cfg.interpolation.quotes) |q| {
            if ((t.quote_flags[q] & (qf_quote | qf_raw)) == qf_quote) {
                t.quote_flags[q] |= qf_interp;
            }
        }
    }

    for (hooks, 0..) |h, hi| {
        for (h.lead_bytes) |b| {
            t.hook_masks[hi][b] = true;
            t.char_flags[b] |= cf_custom;
            is_rule[b] = true;
        }
    }
    for (cfg.prefix_ident.prefixes) |b| {
        t.char_flags[b] |= cf_prefix_ident;
        is_rule[b] = true;
    }
    for (cfg.line_comments) |lc| {
        if (lc.len > 0) {
            t.char_flags[lc[0]] |= cf_line_comment;
            is_rule[lc[0]] = true;
        }
    }
    if (cfg.block_comment[0].len > 0) {
        t.char_flags[cfg.block_comment[0][0]] |= cf_block_comment;
        is_rule[cfg.block_comment[0][0]] = true;
    }
    if (cfg.type_after_arrow) is_rule['-'] = true;
    is_rule['.'] = true;

    const conflict_flags = cf_custom | cf_prefix_ident | cf_line_comment | cf_block_comment;
    for (0..256) |b| {
        if (!is_rule[b]) continue;
        if ((t.quote_flags[b] & qf_quote) != 0 and (t.char_flags[b] & conflict_flags) == 0 and b != '.' and (!cfg.type_after_arrow or b != '-')) {
            t.dispatch[b] = cc_quote;
        } else if (b == '.' and (t.char_flags[b] & conflict_flags) == 0 and (t.quote_flags[b] & qf_quote) == 0) {
            t.dispatch[b] = cc_dot;
        } else {
            t.dispatch[b] = cc_rule;
        }
    }

    return t;
}

/// Generates a comptime-specialized Grammar from declarative CodeConfig and optional hooks.
pub fn makeCodeGrammar(comptime cfg: CodeConfig, comptime hooks_opt: ?[]const CustomHook) Grammar {
    const hooks: []const CustomHook = hooks_opt orelse &.{};
    const tbl = comptime compileTables(cfg, hooks);
    const Runner = struct {
        fn scan(src: []const u8, e: *Emitter) void {
            scanCodeSpec(cfg, hooks, &tbl, src, e);
        }
    };
    return Grammar.init(cfg.name, &Runner.scan, cfg.aliases);
}

inline fn emitQuote(comptime cfg: CodeConfig, comptime tbl: anytype, s: *ScanState, ch: u8) void {
    const n = s.src.len;
    const qf = tbl.quote_flags[ch];
    if (cfg.triple_quotes and s.i + 2 < n and s.src[s.i + 1] == ch and s.src[s.i + 2] == ch) {
        if ((qf & qf_interp) != 0) {
            s.e.emit(s.i, s.i + 3, .string);
            s.i += 3;
            s.line_start = false;
            s.pushMode(.{ .kind = .interp_str, .quote = ch, .triple = true, .multiline = true });
        } else {
            s.i = scanStringDelim(s.src, s.i, s.i + 3, s.src[s.i .. s.i + 3], true, (qf & qf_raw) != 0, cfg.string_escapes, s.e);
            s.line_start = s.i > 0 and s.src[s.i - 1] == '\n';
        }
        return;
    }
    if ((qf & qf_interp) != 0) {
        s.e.emit(s.i, s.i + 1, .string);
        s.i += 1;
        s.line_start = false;
        s.pushMode(.{ .kind = .interp_str, .quote = ch, .triple = false, .multiline = (qf & qf_multi) != 0 });
    } else {
        s.i = scanStringDelim(s.src, s.i, s.i + 1, s.src[s.i .. s.i + 1], (qf & qf_multi) != 0, (qf & qf_raw) != 0, cfg.string_escapes, s.e);
        s.line_start = s.i > 0 and s.src[s.i - 1] == '\n';
    }
}

inline fn emitDot(s: *ScanState) void {
    const n = s.src.len;
    if (s.i + 1 < n and cursor.isDigit(s.src[s.i + 1])) {
        const end = cursor.scanNumber(s.src, s.i);
        s.e.emit(s.i, end, .number);
        s.i = end;
    } else if (s.i + 2 < n and s.src[s.i + 1] == '.' and s.src[s.i + 2] == '.') {
        s.e.emit(s.i, s.i + 3, .punctuation);
        s.i += 3;
    } else if (s.i + 1 < n and s.src[s.i + 1] == '.') {
        s.e.emit(s.i, s.i + 2, .punctuation);
        s.i += 2;
    } else {
        s.e.emit(s.i, s.i + 1, .punctuation);
        s.i += 1;
        s.pushMode(.{ .kind = .after_dot });
    }
    s.line_start = false;
}

inline fn emitIdent(comptime cfg: CodeConfig, comptime tbl: anytype, s: *ScanState) void {
    const n = s.src.len;
    const start = s.i;
    s.i += 1;
    while (s.i < n and (tbl.char_flags[s.src[s.i]] & cf_ident_cont) != 0) s.i += 1;
    if (cfg.bang_macros and s.i < n and s.src[s.i] == '!' and (s.i + 1 >= n or s.src[s.i + 1] != '=')) {
        s.i += 1;
        s.e.emit(start, s.i, .func);
        s.line_start = false;
        return;
    }
    const w = s.src[start..s.i];
    const kind = tbl.words.lookup(w);
    switch (kind) {
        .keyword => {
            s.e.emit(start, s.i, .keyword);
            if (tbl.has_type_after and tbl.type_after_words.lookup(w) == .keyword) {
                s.pushMode(.{ .kind = .type_expect });
            }
        },
        .type, .constant => s.e.emit(start, s.i, kind),
        .plain => {
            if (cursor.hasCallParen(s.src, s.i)) s.e.emit(start, s.i, .func);
        },
        else => {},
    }
    s.line_start = false;
}

inline fn emitPunct(comptime cfg: CodeConfig, comptime tbl: anytype, s: *ScanState) void {
    const n = s.src.len;
    const start = s.i;
    s.i += 1;
    if (s.mode.kind != .root and cfg.interpolation.kind != .none) {
        const open_b: u8 = if (cfg.interpolation.kind == .backslash_paren) '(' else '{';
        const close_b: u8 = if (cfg.interpolation.kind == .backslash_paren) ')' else '}';
        while (s.i < n) {
            const b = s.src[s.i];
            if (tbl.dispatch[b] != cc_punct or b == open_b or b == close_b) break;
            s.i += 1;
        }
    } else {
        while (s.i < n and tbl.dispatch[s.src[s.i]] == cc_punct) s.i += 1;
    }
    s.e.emit(start, s.i, .punctuation);
    s.line_start = false;
}

inline fn emitOper(comptime tbl: anytype, s: *ScanState) void {
    const n = s.src.len;
    const start = s.i;
    s.i += 1;
    while (s.i < n and tbl.dispatch[s.src[s.i]] == cc_oper) s.i += 1;
    s.e.emit(start, s.i, .operator);
    s.line_start = false;
}

fn scanCodeSpec(
    comptime cfg: CodeConfig,
    comptime hooks: []const CustomHook,
    comptime tbl: anytype,
    src: []const u8,
    e: *Emitter,
) void {
    const n = src.len;
    if (n == 0) return;

    var s: ScanState = .{ .src = src, .e = e };
    while (s.i < n and !e.stopped()) {
        switch (s.mode.kind) {
            .after_dot => {
                while (s.i < n and (src[s.i] == ' ' or src[s.i] == '\t' or src[s.i] == '\n' or src[s.i] == '\r')) {
                    s.line_start = src[s.i] == '\n';
                    s.i += 1;
                }
                if (s.i < n and (tbl.char_flags[src[s.i]] & cf_ident_start) != 0) {
                    const start = s.i;
                    s.i += 1;
                    while (s.i < n and (tbl.char_flags[src[s.i]] & cf_ident_cont) != 0) s.i += 1;
                    if (cursor.hasCallParen(src, s.i)) e.emit(start, s.i, .func);
                    s.line_start = false;
                }
                s.popMode();
            },
            .type_expect => {
                while (s.i < n and (src[s.i] == ' ' or src[s.i] == '\t' or src[s.i] == '\n' or src[s.i] == '\r')) {
                    s.line_start = src[s.i] == '\n';
                    s.i += 1;
                }
                if (s.i < n and (tbl.char_flags[src[s.i]] & cf_ident_start) != 0) {
                    const start = s.i;
                    s.i += 1;
                    while (s.i < n and (tbl.char_flags[src[s.i]] & cf_ident_cont) != 0) s.i += 1;
                    switch (tbl.words.lookup(src[start..s.i])) {
                        .keyword => e.emit(start, s.i, .keyword),
                        .constant => e.emit(start, s.i, .constant),
                        else => e.emit(start, s.i, .type),
                    }
                    s.line_start = false;
                }
                s.popMode();
            },
            .interp_str => {
                const ik = cfg.interpolation.kind;
                const ch = src[s.i];
                if (s.mode.triple and s.i + 2 < n and ch == s.mode.quote and src[s.i + 1] == s.mode.quote and src[s.i + 2] == s.mode.quote) {
                    e.emit(s.i, s.i + 3, .string);
                    s.i += 3;
                    s.line_start = false;
                    s.popMode();
                    continue;
                }
                if (!s.mode.triple and ch == s.mode.quote) {
                    e.emit(s.i, s.i + 1, .string);
                    s.i += 1;
                    s.line_start = false;
                    s.popMode();
                    continue;
                }
                if (!s.mode.multiline and ch == '\n') {
                    s.i += 1;
                    s.line_start = true;
                    s.popMode();
                    continue;
                }
                const matched_interp = switch (ik) {
                    .dollar_brace => ch == '$' and s.i + 1 < n and src[s.i + 1] == '{',
                    .hash_brace => ch == '#' and s.i + 1 < n and src[s.i + 1] == '{',
                    .backslash_paren => ch == '\\' and s.i + 1 < n and src[s.i + 1] == '(',
                    .none => false,
                };
                if (matched_interp) {
                    e.emit(s.i, s.i + 2, .keyword);
                    s.i += 2;
                    s.line_start = false;
                    s.pushMode(.{ .kind = .interp_expr });
                    continue;
                }
                if (cfg.string_escapes and ch == '\\') {
                    const esc_end = cursor.scanEscape(src, s.i);
                    e.emit(s.i, esc_end, .escape);
                    s.i = esc_end;
                    s.line_start = src[s.i - 1] == '\n';
                    continue;
                }
                const start = s.i;
                while (true) {
                    s.line_start = src[s.i] == '\n';
                    s.i += 1;
                    if (s.i >= n) break;
                    const b = src[s.i];
                    if (b == s.mode.quote or (!s.mode.multiline and b == '\n')) break;
                    if (b == '\\' and (cfg.string_escapes or ik == .backslash_paren)) break;
                    if ((ik == .dollar_brace and b == '$') or (ik == .hash_brace and b == '#')) break;
                }
                e.emit(start, s.i, .string);
            },
            .root, .interp_expr, .interp_nested => {
                const ch = src[s.i];
                if (s.mode.kind != .root and cfg.interpolation.kind != .none) {
                    const open_b: u8 = if (cfg.interpolation.kind == .backslash_paren) '(' else '{';
                    const close_b: u8 = if (cfg.interpolation.kind == .backslash_paren) ')' else '}';
                    if (ch == open_b) {
                        e.emit(s.i, s.i + 1, .punctuation);
                        s.i += 1;
                        s.line_start = false;
                        s.pushMode(.{ .kind = .interp_nested });
                        continue;
                    }
                    if (ch == close_b) {
                        const kind: TokenKind = if (s.mode.kind == .interp_expr) .keyword else .punctuation;
                        e.emit(s.i, s.i + 1, kind);
                        s.i += 1;
                        s.line_start = false;
                        s.popMode();
                        continue;
                    }
                }

                switch (tbl.dispatch[ch]) {
                    cc_rule => {
                        const cf = tbl.char_flags[ch];
                        if (ch == '.' and s.i + 1 < n and cursor.isDigit(src[s.i + 1])) {
                            const end = cursor.scanNumber(src, s.i);
                            e.emit(s.i, end, .number);
                            s.i = end;
                            s.line_start = false;
                            continue;
                        }
                        if ((cf & cf_custom) != 0) {
                            var matched = false;
                            inline for (hooks, 0..) |h, hi| {
                                if (tbl.hook_masks[hi][ch]) {
                                    const next = h.scan(src, s.i, s.line_start, e);
                                    if (next > s.i) {
                                        s.i = next;
                                        s.line_start = src[s.i - 1] == '\n';
                                        matched = true;
                                        break;
                                    }
                                }
                            }
                            if (matched) continue;
                        }
                        if ((cf & cf_prefix_ident) != 0) {
                            const next = tryPrefixIdent(src, s.i, tbl.has_prefix_cont, &tbl.prefix_cont, .variable, e);
                            if (next > s.i) {
                                s.i = next;
                                s.line_start = false;
                                continue;
                            }
                        }
                        if ((cf & cf_line_comment) != 0) {
                            var matched_lc = false;
                            inline for (cfg.line_comments) |lc| {
                                if (std.mem.startsWith(u8, src[s.i..], lc)) {
                                    const body = s.i + lc.len;
                                    const end = std.mem.indexOfScalarPos(u8, src, body, '\n') orelse n;
                                    cursor.emitCommentWithTodo(src, s.i, end, e);
                                    s.i = end;
                                    s.line_start = false;
                                    matched_lc = true;
                                    break;
                                }
                            }
                            if (matched_lc) continue;
                        }
                        if ((cf & cf_block_comment) != 0) {
                            const open_s = cfg.block_comment[0];
                            if (std.mem.startsWith(u8, src[s.i..], open_s)) {
                                var cur = cursor.Cursor.init(src, s.i + open_s.len);
                                if (cfg.nested_block_comments) {
                                    cur.scanNestedComment(open_s, cfg.block_comment[1]);
                                } else {
                                    _ = cur.scanUntil(cfg.block_comment[1]);
                                }
                                cursor.emitCommentWithTodo(src, s.i, cur.pos, e);
                                s.i = cur.pos;
                                s.line_start = s.i > 0 and src[s.i - 1] == '\n';
                                continue;
                            }
                        }
                        if ((tbl.quote_flags[ch] & qf_quote) != 0) {
                            emitQuote(cfg, tbl, &s, ch);
                            continue;
                        }
                        if (ch == '-' and cfg.type_after_arrow and s.i + 1 < n and src[s.i + 1] == '>') {
                            e.emit(s.i, s.i + 2, .operator);
                            s.i += 2;
                            s.line_start = false;
                            s.pushMode(.{ .kind = .type_expect });
                            continue;
                        }
                        if (ch == '.') {
                            emitDot(&s);
                            continue;
                        }
                        if ((cf & cf_ident_start) != 0) {
                            emitIdent(cfg, tbl, &s);
                        } else if ((cf & cf_punct) != 0) {
                            emitPunct(cfg, tbl, &s);
                        } else if ((cf & cf_oper) != 0) {
                            emitOper(tbl, &s);
                        } else {
                            s.line_start = false;
                            s.i += 1;
                        }
                    },
                    cc_quote => emitQuote(cfg, tbl, &s, ch),
                    cc_dot => emitDot(&s),
                    cc_space => {
                        if (ch == '\n') s.line_start = true;
                        s.i += 1;
                        while (s.i < n) {
                            switch (src[s.i]) {
                                '\n' => {
                                    s.line_start = true;
                                    s.i += 1;
                                },
                                ' ', '\t', '\r' => s.i += 1,
                                else => break,
                            }
                        }
                    },
                    cc_ident => emitIdent(cfg, tbl, &s),
                    cc_digit => {
                        const end = cursor.scanNumber(src, s.i);
                        e.emit(s.i, end, .number);
                        s.i = end;
                        s.line_start = false;
                    },
                    cc_punct => emitPunct(cfg, tbl, &s),
                    cc_oper => emitOper(tbl, &s),
                    else => {
                        s.line_start = false;
                        s.i += 1;
                        while (s.i < n and tbl.dispatch[src[s.i]] == cc_other) s.i += 1;
                    },
                }
            },
        }
    }
}
