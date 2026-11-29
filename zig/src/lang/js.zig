const std = @import("std");
const cursor = @import("../cursor.zig");
const engine = @import("../engine.zig");
const token = @import("../token.zig");
const wordtable = @import("../wordtable.zig");
const code = @import("code.zig");
const formats = @import("formats.zig");
const h = @import("js_helpers.zig");

const Emitter = engine.Emitter;
const Grammar = engine.Grammar;
const WordTable = wordtable.WordTable;

const js_keywords = "as async await break case catch class const continue debugger default delete do else enum export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield";
const ts_keywords = js_keywords ++ " abstract asserts declare implements infer interface is keyof module namespace override private protected public readonly satisfies type using";
const ts_types = "any bigint boolean never number object string symbol unknown void";
const js_consts = "true false null undefined NaN Infinity";

const JSMode = enum {
    expr,
    val,
    after_dot,
    obj_key,
    obj_expr,
    obj_val,
    switch_head,
    switch_expr,
    switch_val,
    template,
    tpl_expr,
    tpl_val,
    type_name,

    fn isExpr(self: JSMode) bool {
        return switch (self) {
            .expr, .obj_key, .obj_expr, .switch_expr, .tpl_expr => true,
            else => false,
        };
    }

    fn exprPair(self: JSMode) JSMode {
        return switch (self) {
            .obj_key, .obj_expr, .obj_val => .obj_expr,
            .switch_expr, .switch_val => .switch_expr,
            .tpl_expr, .tpl_val => .tpl_expr,
            else => .expr,
        };
    }

    fn valPair(self: JSMode) JSMode {
        return switch (self) {
            .obj_key, .obj_expr, .obj_val => .obj_val,
            .switch_expr, .switch_val => .switch_val,
            .tpl_expr, .tpl_val => .tpl_val,
            else => .val,
        };
    }
};

const jd_other: u8 = 0;
const jd_space: u8 = 1;
const jd_ident: u8 = 2;
const jd_digit: u8 = 3;
const jd_quote: u8 = 4;
const jd_backtick: u8 = 5;
const jd_slash: u8 = 6;
const jd_dot: u8 = 7;
const jd_open_group: u8 = 8;
const jd_open_brace: u8 = 9;
const jd_mode_punct: u8 = 10;
const jd_eq: u8 = 11;
const jd_plus: u8 = 12;
const jd_minus: u8 = 13;
const jd_at: u8 = 14;
const jd_lt: u8 = 15;
const jd_oper: u8 = 16;

const js_dispatch: [256]u8 = blk: {
    var t: [256]u8 = @splat(jd_other);
    for (0..256) |b| {
        const c: u8 = @intCast(b);
        if (cursor.isIdentStart(c) or c == '$') {
            t[b] = jd_ident;
        } else if (cursor.isDigit(c)) {
            t[b] = jd_digit;
        }
    }
    for (" \t\n\r") |b| t[b] = jd_space;
    t['"'] = jd_quote;
    t['\''] = jd_quote;
    t['`'] = jd_backtick;
    t['/'] = jd_slash;
    t['.'] = jd_dot;
    t['('] = jd_open_group;
    t['['] = jd_open_group;
    t['{'] = jd_open_brace;
    for (")]}" ++ ",;:") |b| t[b] = jd_mode_punct;
    t['='] = jd_eq;
    t['+'] = jd_plus;
    t['-'] = jd_minus;
    t['@'] = jd_at;
    t['<'] = jd_lt;
    for ("*%&|^~!>?") |b| t[b] = jd_oper;
    break :blk t;
};

inline fn isJSIdentStart(c: u8) bool {
    return cursor.isIdentStart(c) or c == '$';
}

inline fn isJSIdentCont(c: u8) bool {
    return cursor.isIdentCont(c) or c == '$';
}

fn isJSPlainPunct(m: JSMode, c: u8) bool {
    return switch (c) {
        ':' => m != .obj_key,
        ',', ';' => m == .expr or m == .val or m == .switch_expr or m == .switch_val or m == .tpl_expr or m == .tpl_val,
        ')', ']' => m != .expr and m != .val,
        else => false,
    };
}

fn isJSPlainOper(jsx_mode: bool, c: u8) bool {
    return switch (c) {
        '*', '%', '&', '|', '^', '~', '!', '>', '?' => true,
        '<' => !jsx_mode,
        else => false,
    };
}

fn popMode(stack: *[64]JSMode, sp: *usize) JSMode {
    if (sp.* > 0) {
        sp.* -= 1;
        return stack[sp.*];
    }
    return .expr;
}

fn swapMode(stack: *[64]JSMode, sp: usize, target: JSMode) JSMode {
    stack[sp] = target;
    return target;
}

fn pushMode(stack: *[64]JSMode, sp: *usize, cur: JSMode, target: JSMode) JSMode {
    if (sp.* + 1 < stack.len) {
        sp.* += 1;
        stack[sp.*] = target;
        return target;
    }
    return cur;
}

fn swapPushMode(stack: *[64]JSMode, sp: *usize, ret_state: JSMode, target: JSMode) JSMode {
    stack[sp.*] = ret_state;
    if (sp.* + 1 < stack.len) {
        sp.* += 1;
        stack[sp.*] = target;
        return target;
    }
    return ret_state;
}

fn scanJSComment(src: []const u8, i: usize, e: *Emitter) ?usize {
    const n = src.len;
    if (i + 1 >= n or src[i] != '/') return null;
    if (src[i + 1] == '/') {
        const end = std.mem.indexOfScalarPos(u8, src, i + 2, '\n') orelse n;
        cursor.emitCommentWithTodo(src, i, end, e);
        return end;
    }
    if (src[i + 1] == '*') {
        var cur = cursor.Cursor.init(src, i + 2);
        _ = cur.scanUntil("*/");
        cursor.emitCommentWithTodo(src, i, cur.pos, e);
        return cur.pos;
    }
    return null;
}

inline fn emitJSPunct(src: []const u8, i: *usize, stack: *[64]JSMode, sp: usize, mode: *JSMode, expr_state: JSMode, e: *Emitter) void {
    const n = src.len;
    const start = i.*;
    i.* += 1;
    while (i.* < n and isJSPlainPunct(mode.*, src[i.*])) i.* += 1;
    e.emit(start, i.*, .punctuation);
    mode.* = swapMode(stack, sp, expr_state);
}

inline fn emitJSOper(src: []const u8, i: *usize, stack: *[64]JSMode, sp: usize, mode: *JSMode, expr_state: JSMode, comptime jsx_mode: bool, e: *Emitter) void {
    const n = src.len;
    const start = i.*;
    i.* += 1;
    while (i.* < n and isJSPlainOper(jsx_mode, src[i.*])) i.* += 1;
    e.emit(start, i.*, .operator);
    mode.* = swapMode(stack, sp, expr_state);
}

fn scanJS(
    comptime words: *const WordTable,
    comptime typed: bool,
    comptime jsx_mode: bool,
    self_fn: fn () *const Grammar,
    src: []const u8,
    e: *Emitter,
) void {
    const n = src.len;
    if (n == 0) return;

    var stack: [64]JSMode = @splat(.expr);
    var sp: usize = 0;
    var mode: JSMode = .expr;
    var i: usize = 0;

    while (i < n and !e.stopped()) {
        switch (mode) {
            .after_dot => {
                while (i < n and (src[i] == ' ' or src[i] == '\t' or src[i] == '\n' or src[i] == '\r')) i += 1;
                if (scanJSComment(src, i, e)) |next| {
                    i = next;
                    continue;
                }
                if (i < n and isJSIdentStart(src[i])) {
                    const start = i;
                    i += 1;
                    while (i < n and isJSIdentCont(src[i])) i += 1;
                    if (h.hasJSCallParen(src, i) or h.isJSFuncRHS(src, i)) {
                        e.emit(start, i, .func);
                    }
                }
                mode = popMode(&stack, &sp);
            },
            .type_name => {
                while (i < n and (src[i] == ' ' or src[i] == '\t' or src[i] == '\n' or src[i] == '\r')) i += 1;
                if (i < n and isJSIdentStart(src[i])) {
                    const start = i;
                    i += 1;
                    while (i < n and isJSIdentCont(src[i])) i += 1;
                    switch (words.lookup(src[start..i])) {
                        .keyword => e.emit(start, i, .keyword),
                        .constant => e.emit(start, i, .constant),
                        else => e.emit(start, i, .type),
                    }
                }
                mode = popMode(&stack, &sp);
            },
            .switch_head => {
                while (i < n and (src[i] == ' ' or src[i] == '\t' or src[i] == '\n' or src[i] == '\r')) i += 1;
                if (i >= n) return;
                if (scanJSComment(src, i, e)) |next| {
                    i = next;
                    continue;
                }
                const ch = src[i];
                if (ch == '(') {
                    e.emit(i, i + 1, .punctuation);
                    i += 1;
                    mode = pushMode(&stack, &sp, mode, .expr);
                    continue;
                }
                if (ch == '{') {
                    e.emit(i, i + 1, .punctuation);
                    i += 1;
                    mode = swapMode(&stack, sp, .switch_expr);
                    continue;
                }
                mode = popMode(&stack, &sp);
            },
            .template => {
                const ch = src[i];
                if (ch == '`') {
                    e.emit(i, i + 1, .string);
                    i += 1;
                    mode = popMode(&stack, &sp);
                    continue;
                }
                if (ch == '$' and i + 1 < n and src[i + 1] == '{') {
                    e.emit(i, i + 2, .keyword);
                    i += 2;
                    mode = pushMode(&stack, &sp, mode, .tpl_expr);
                    continue;
                }
                if (ch == '\\') {
                    const esc_end = cursor.scanEscape(src, i);
                    e.emit(i, esc_end, .escape);
                    i = esc_end;
                    continue;
                }
                const start = i;
                while (true) {
                    i += 1;
                    if (i >= n) break;
                    const b = src[i];
                    if (b == '`' or b == '$' or b == '\\') break;
                }
                e.emit(start, i, .string);
            },
            else => {
                const ch = src[i];
                const expr_state = mode.exprPair();
                const val_state = mode.valPair();
                const is_expr = mode.isExpr();

                switch (js_dispatch[ch]) {
                    jd_space => {
                        i += 1;
                        while (i < n and (src[i] == ' ' or src[i] == '\t' or src[i] == '\n' or src[i] == '\r')) i += 1;
                    },
                    jd_ident => {
                        const start = i;
                        i += 1;
                        while (i < n and isJSIdentCont(src[i])) i += 1;
                        const w = src[start..i];
                        if (mode == .obj_key) {
                            if (h.hasJSPropColon(src, i)) continue;
                            const kw_kind = words.lookup(w);
                            if (kw_kind == .keyword and std.mem.eql(u8, w, "switch")) {
                                e.emit(start, i, .keyword);
                                mode = pushMode(&stack, &sp, mode, .switch_head);
                                continue;
                            }
                            if ((kw_kind == .plain or !h.isJSControlFlowWithParen(w)) and h.hasJSCallParen(src, i)) {
                                e.emit(start, i, .func);
                                mode = swapMode(&stack, sp, val_state);
                                continue;
                            }
                        }

                        var kind = words.lookup(w);
                        if (kind == .keyword) {
                            e.emit(start, i, .keyword);
                            if (std.mem.eql(u8, w, "switch")) {
                                mode = pushMode(&stack, &sp, mode, .switch_head);
                                continue;
                            }
                            if (std.mem.eql(u8, w, "class") or std.mem.eql(u8, w, "enum") or std.mem.eql(u8, w, "extends") or
                                std.mem.eql(u8, w, "implements") or std.mem.eql(u8, w, "new") or std.mem.eql(u8, w, "instanceof"))
                            {
                                mode = pushMode(&stack, &sp, mode, .type_name);
                                continue;
                            }
                            if (typed and (std.mem.eql(u8, w, "interface") or std.mem.eql(u8, w, "type") or
                                std.mem.eql(u8, w, "as") or std.mem.eql(u8, w, "satisfies")))
                            {
                                mode = pushMode(&stack, &sp, mode, .type_name);
                                continue;
                            }
                            mode = swapMode(&stack, sp, if (h.canJSKeywordPrecedeRegex(w)) expr_state else val_state);
                            continue;
                        }
                        if (kind == .plain and (h.hasJSCallParen(src, i) or h.isJSFuncRHS(src, i))) {
                            kind = .func;
                        }
                        if (kind != .plain) e.emit(start, i, kind);
                        mode = swapMode(&stack, sp, val_state);
                    },
                    jd_digit => {
                        const end = cursor.scanNumber(src, i);
                        e.emit(i, end, .number);
                        i = end;
                        mode = swapMode(&stack, sp, val_state);
                    },
                    jd_quote => {
                        i = code.scanStringDelim(src, i, i + 1, src[i .. i + 1], false, false, true, e);
                        mode = swapMode(&stack, sp, val_state);
                    },
                    jd_backtick => {
                        e.emit(i, i + 1, .string);
                        i += 1;
                        mode = swapPushMode(&stack, &sp, val_state, .template);
                    },
                    jd_slash => {
                        if (scanJSComment(src, i, e)) |next| {
                            i = next;
                            continue;
                        }
                        if (is_expr) {
                            const end = formats.trySlashRegex(src, i, false, "dgimsuvy", e);
                            if (end > i) {
                                i = end;
                                mode = swapMode(&stack, sp, val_state);
                                continue;
                            }
                        }
                        emitJSOper(src, &i, &stack, sp, &mode, expr_state, jsx_mode, e);
                    },
                    jd_dot => {
                        if (i + 1 < n and cursor.isDigit(src[i + 1])) {
                            const end = cursor.scanNumber(src, i);
                            e.emit(i, end, .number);
                            i = end;
                            mode = swapMode(&stack, sp, val_state);
                        } else if (i + 2 < n and src[i + 1] == '.' and src[i + 2] == '.') {
                            e.emit(i, i + 3, .punctuation);
                            i += 3;
                        } else {
                            e.emit(i, i + 1, .punctuation);
                            i += 1;
                            mode = swapPushMode(&stack, &sp, val_state, .after_dot);
                        }
                    },
                    jd_open_group => {
                        e.emit(i, i + 1, .punctuation);
                        i += 1;
                        mode = swapPushMode(&stack, &sp, val_state, .expr);
                    },
                    jd_open_brace => {
                        e.emit(i, i + 1, .punctuation);
                        i += 1;
                        mode = swapPushMode(&stack, &sp, val_state, .obj_key);
                    },
                    jd_mode_punct => {
                        switch (mode) {
                            .expr, .val => {
                                if (ch == ')' or ch == ']' or ch == '}') {
                                    e.emit(i, i + 1, .punctuation);
                                    i += 1;
                                    mode = popMode(&stack, &sp);
                                    continue;
                                }
                            },
                            .obj_key => {
                                if (ch == ',' or ch == ';') {
                                    e.emit(i, i + 1, .punctuation);
                                    i += 1;
                                    continue;
                                }
                                if (ch == ':') {
                                    e.emit(i, i + 1, .punctuation);
                                    i += 1;
                                    mode = swapMode(&stack, sp, .obj_expr);
                                    continue;
                                }
                                if (ch == '}') {
                                    e.emit(i, i + 1, .punctuation);
                                    i += 1;
                                    mode = popMode(&stack, &sp);
                                    continue;
                                }
                            },
                            .obj_expr, .obj_val => {
                                if (ch == ',' or ch == ';') {
                                    e.emit(i, i + 1, .punctuation);
                                    i += 1;
                                    mode = swapMode(&stack, sp, .obj_key);
                                    continue;
                                }
                                if (ch == '}') {
                                    e.emit(i, i + 1, .punctuation);
                                    i += 1;
                                    mode = popMode(&stack, &sp);
                                    continue;
                                }
                            },
                            .switch_expr, .switch_val => {
                                if (ch == '}') {
                                    e.emit(i, i + 1, .punctuation);
                                    i += 1;
                                    mode = popMode(&stack, &sp);
                                    continue;
                                }
                            },
                            .tpl_expr, .tpl_val => {
                                if (ch == '}') {
                                    e.emit(i, i + 1, .keyword);
                                    i += 1;
                                    mode = popMode(&stack, &sp);
                                    continue;
                                }
                            },
                            else => {},
                        }
                        emitJSPunct(src, &i, &stack, sp, &mode, expr_state, e);
                    },
                    jd_eq => {
                        if (i + 1 < n and src[i + 1] == '>') {
                            e.emit(i, i + 2, .keyword);
                            i += 2;
                            mode = swapMode(&stack, sp, expr_state);
                            continue;
                        }
                        emitJSOper(src, &i, &stack, sp, &mode, expr_state, jsx_mode, e);
                    },
                    jd_plus, jd_minus => {
                        if (i + 1 < n and src[i + 1] == ch) {
                            e.emit(i, i + 2, .operator);
                            i += 2;
                            mode = swapMode(&stack, sp, val_state);
                            continue;
                        }
                        emitJSOper(src, &i, &stack, sp, &mode, expr_state, jsx_mode, e);
                    },
                    jd_at => {
                        if (typed and i + 1 < n and cursor.isIdentStart(src[i + 1])) {
                            var end = i + 2;
                            while (end < n and cursor.isIdentCont(src[end])) end += 1;
                            e.emit(i, end, .variable);
                            i = end;
                        } else {
                            i += 1;
                        }
                    },
                    jd_lt => {
                        if (jsx_mode and (is_expr or (i + 1 < n and src[i + 1] == '/'))) {
                            const end = h.tryJSXTag(src, i, self_fn(), e);
                            if (end > i) {
                                i = end;
                                mode = swapMode(&stack, sp, val_state);
                                continue;
                            }
                        }
                        emitJSOper(src, &i, &stack, sp, &mode, expr_state, jsx_mode, e);
                    },
                    jd_oper => emitJSOper(src, &i, &stack, sp, &mode, expr_state, jsx_mode, e),
                    else => {
                        i += 1;
                        while (i < n and js_dispatch[src[i]] == jd_other) i += 1;
                    },
                }
            },
        }
    }
}

fn makeJSGrammar(
    comptime name: []const u8,
    comptime keywords: []const u8,
    comptime types: []const u8,
    comptime typed: bool,
    comptime jsx_mode: bool,
    comptime aliases: []const []const u8,
    comptime self_fn: fn () *const Grammar,
) Grammar {
    const table = comptime WordTable.initComptime(false, &.{
        .{ .kind = .keyword, .words = keywords },
        .{ .kind = .type, .words = types },
        .{ .kind = .constant, .words = js_consts },
    });
    const Runner = struct {
        fn scan(src: []const u8, e: *Emitter) void {
            scanJS(&table, typed, jsx_mode, self_fn, src, e);
        }
    };
    return Grammar.init(name, &Runner.scan, aliases);
}

const js_grammar = makeJSGrammar("js", js_keywords, "", false, false, &.{ "javascript", "mjs", "cjs" }, js);
const ts_grammar = makeJSGrammar("ts", ts_keywords, ts_types, true, false, &.{ "typescript", "mts", "cts" }, ts);
const jsx_grammar = makeJSGrammar("jsx", js_keywords, "", false, true, &.{}, jsx);
const tsx_grammar = makeJSGrammar("tsx", ts_keywords, ts_types, true, true, &.{}, tsx);

pub fn js() *const Grammar {
    return &js_grammar;
}
pub fn ts() *const Grammar {
    return &ts_grammar;
}
pub fn jsx() *const Grammar {
    return &jsx_grammar;
}
pub fn tsx() *const Grammar {
    return &tsx_grammar;
}
