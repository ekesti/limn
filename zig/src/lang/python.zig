const std = @import("std");
const cursor = @import("../cursor.zig");
const engine = @import("../engine.zig");
const token = @import("../token.zig");
const wordtable = @import("../wordtable.zig");
const shared = @import("shared.zig");

const Emitter = engine.Emitter;
const Grammar = engine.Grammar;
const WordTable = wordtable.WordTable;

const PyModeKind = enum {
    root,
    after_dot,
    expr,
    nested_brace,
    type_expect,
    fstr,
};

const PyMode = struct {
    kind: PyModeKind = .root,
    quote: u8 = 0,
    triple: bool = false,
    escapes: bool = false,
};

const py_punct: [256]bool = blk: {
    var t: [256]bool = @splat(false);
    for ("{}()[],;:") |b| t[b] = true;
    break :blk t;
};

const py_oper: [256]bool = blk: {
    var t: [256]bool = @splat(false);
    for ("+*/%&|^~!=<>?") |b| t[b] = true;
    break :blk t;
};

const py_words = WordTable.initComptime(false, &.{
    .{ .kind = .keyword, .words = "and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return try while with yield" },
    .{ .kind = .type, .words = "bool bytearray bytes complex dict float frozenset int list memoryview object range set slice str tuple type" },
    .{ .kind = .constant, .words = "True False None Ellipsis NotImplemented" },
});

fn emitPyIdent(src: []const u8, start: usize, end: usize, e: *Emitter) bool {
    const w = src[start..end];
    var kind = py_words.lookup(w);
    if (kind == .plain and cursor.hasCallParen(src, end)) {
        kind = .func;
    }
    if (kind != .plain) e.emit(start, end, kind);
    return kind == .keyword and std.mem.eql(u8, w, "class");
}

inline fn isPyPrefixByte(ch: u8) bool {
    return switch (ch) {
        'f', 'F', 'r', 'R', 'b', 'B', 'u', 'U' => true,
        else => false,
    };
}

const PrefixedResult = struct {
    next: usize,
    mode: PyMode,
    push: bool,
};

fn tryPyPrefixedStr(src: []const u8, pos: usize, e: *Emitter) PrefixedResult {
    const n = src.len;
    var p = pos;
    var is_f = false;
    var is_r = false;
    while (p < n and p < pos + 2 and isPyPrefixByte(src[p])) {
        switch (src[p]) {
            'f', 'F' => is_f = true,
            'r', 'R' => is_r = true,
            else => {},
        }
        p += 1;
    }
    if (p >= n or (src[p] != '"' and src[p] != '\'')) {
        return .{ .next = 0, .mode = .{}, .push = false };
    }
    const q = src[p];
    const triple = p + 2 < n and src[p + 1] == q and src[p + 2] == q;
    const body_start = if (triple) p + 3 else p + 1;
    const close_delim = if (triple) src[p .. p + 3] else src[p .. p + 1];
    if (!is_f) {
        const end = shared.scanStringDelim(src, pos, body_start, close_delim, triple, is_r, !is_r, e);
        return .{ .next = end, .mode = .{}, .push = false };
    }
    e.emit(pos, body_start, .string);
    return .{
        .next = body_start,
        .mode = .{ .kind = .fstr, .quote = q, .triple = triple, .escapes = !is_r },
        .push = true,
    };
}

fn scanPython(src: []const u8, e: *Emitter) void {
    const n = src.len;
    if (n == 0) return;

    var stack: [32]PyMode = @splat(PyMode{});
    var sp: usize = 0;
    var mode: PyMode = .{};
    var i: usize = 0;

    while (i < n and !e.stopped()) {
        switch (mode.kind) {
            .after_dot => {
                while (i < n and (src[i] == ' ' or src[i] == '\t' or src[i] == '\n' or src[i] == '\r')) i += 1;
                if (i < n and cursor.isIdentStart(src[i])) {
                    const start = i;
                    i += 1;
                    while (i < n and cursor.isIdentCont(src[i])) i += 1;
                    if (cursor.hasCallParen(src, i)) e.emit(start, i, .func);
                }
                if (sp > 0) {
                    sp -= 1;
                    mode = stack[sp];
                } else {
                    mode = .{};
                }
            },
            .type_expect => {
                while (i < n and (src[i] == ' ' or src[i] == '\t' or src[i] == '\n' or src[i] == '\r')) i += 1;
                if (i < n and cursor.isIdentStart(src[i])) {
                    const start = i;
                    i += 1;
                    while (i < n and cursor.isIdentCont(src[i])) i += 1;
                    switch (py_words.lookup(src[start..i])) {
                        .keyword => e.emit(start, i, .keyword),
                        .constant => e.emit(start, i, .constant),
                        else => e.emit(start, i, .type),
                    }
                }
                if (sp > 0) {
                    sp -= 1;
                    mode = stack[sp];
                } else {
                    mode = .{};
                }
            },
            .fstr => {
                const ch = src[i];
                if (mode.triple and i + 2 < n and ch == mode.quote and src[i + 1] == mode.quote and src[i + 2] == mode.quote) {
                    e.emit(i, i + 3, .string);
                    i += 3;
                    if (sp > 0) {
                        sp -= 1;
                        mode = stack[sp];
                    }
                    continue;
                }
                if (!mode.triple and ch == mode.quote) {
                    e.emit(i, i + 1, .string);
                    i += 1;
                    if (sp > 0) {
                        sp -= 1;
                        mode = stack[sp];
                    }
                    continue;
                }
                if (!mode.triple and ch == '\n') {
                    i += 1;
                    if (sp > 0) {
                        sp -= 1;
                        mode = stack[sp];
                    }
                    continue;
                }
                if ((ch == '{' or ch == '}') and i + 1 < n and src[i + 1] == ch) {
                    e.emit(i, i + 2, .escape);
                    i += 2;
                    continue;
                }
                if (ch == '{') {
                    e.emit(i, i + 1, .keyword);
                    i += 1;
                    if (sp + 1 < stack.len) {
                        sp += 1;
                        mode = .{ .kind = .expr };
                        stack[sp] = mode;
                    }
                    continue;
                }
                if (mode.escapes and ch == '\\') {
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
                    if (b == mode.quote or (!mode.triple and b == '\n') or b == '{' or b == '}') break;
                    if (mode.escapes and b == '\\') break;
                }
                e.emit(start, i, .string);
            },
            .root, .expr, .nested_brace => {
                const ch = src[i];
                if (ch == '{' and mode.kind != .root) {
                    e.emit(i, i + 1, .punctuation);
                    i += 1;
                    if (sp + 1 < stack.len) {
                        sp += 1;
                        mode = .{ .kind = .nested_brace };
                        stack[sp] = mode;
                    }
                } else if (ch == '}' and mode.kind != .root) {
                    const kind: token.TokenKind = if (mode.kind == .expr) .keyword else .punctuation;
                    e.emit(i, i + 1, kind);
                    i += 1;
                    if (sp > 0) {
                        sp -= 1;
                        mode = stack[sp];
                    }
                } else if (ch == ' ' or ch == '\t' or ch == '\n' or ch == '\r') {
                    i += 1;
                    while (i < n and (src[i] == ' ' or src[i] == '\t' or src[i] == '\n' or src[i] == '\r')) i += 1;
                } else if (ch == '#') {
                    const end = std.mem.indexOfScalarPos(u8, src, i + 1, '\n') orelse n;
                    cursor.emitCommentWithTodo(src, i, end, e);
                    i = end;
                } else if (isPyPrefixByte(ch)) {
                    const res = tryPyPrefixedStr(src, i, e);
                    if (res.next > i) {
                        i = res.next;
                        if (res.push and sp + 1 < stack.len) {
                            sp += 1;
                            mode = res.mode;
                            stack[sp] = mode;
                        }
                    } else {
                        const start = i;
                        i += 1;
                        while (i < n and cursor.isIdentCont(src[i])) i += 1;
                        _ = emitPyIdent(src, start, i, e);
                    }
                } else if (ch == '"' or ch == '\'') {
                    if (i + 2 < n and src[i + 1] == ch and src[i + 2] == ch) {
                        i = shared.scanStringDelim(src, i, i + 3, src[i .. i + 3], true, false, true, e);
                    } else {
                        i = shared.scanStringDelim(src, i, i + 1, src[i .. i + 1], false, false, true, e);
                    }
                } else if (ch == '@') {
                    if (i + 1 < n and cursor.isIdentStart(src[i + 1])) {
                        var end = i + 2;
                        while (end < n and cursor.isIdentCont(src[end])) end += 1;
                        e.emit(i, end, .variable);
                        i = end;
                    } else {
                        i += 1;
                    }
                } else if (ch == '-' and i + 1 < n and src[i + 1] == '>') {
                    e.emit(i, i + 2, .operator);
                    i += 2;
                    if (sp + 1 < stack.len) {
                        sp += 1;
                        mode = .{ .kind = .type_expect };
                        stack[sp] = mode;
                    }
                } else if (ch == '.') {
                    if (i + 1 < n and cursor.isDigit(src[i + 1])) {
                        const end = cursor.scanNumber(src, i);
                        e.emit(i, end, .number);
                        i = end;
                    } else if (i + 2 < n and src[i + 1] == '.' and src[i + 2] == '.') {
                        e.emit(i, i + 3, .punctuation);
                        i += 3;
                    } else if (i + 1 < n and src[i + 1] == '.') {
                        e.emit(i, i + 2, .punctuation);
                        i += 2;
                    } else {
                        e.emit(i, i + 1, .punctuation);
                        i += 1;
                        if (sp + 1 < stack.len) {
                            sp += 1;
                            mode = .{ .kind = .after_dot };
                            stack[sp] = mode;
                        }
                    }
                } else if (cursor.isDigit(ch)) {
                    const end = cursor.scanNumber(src, i);
                    e.emit(i, end, .number);
                    i = end;
                } else if (cursor.isIdentStart(ch)) {
                    const start = i;
                    i += 1;
                    while (i < n and cursor.isIdentCont(src[i])) i += 1;
                    if (emitPyIdent(src, start, i, e) and sp + 1 < stack.len) {
                        sp += 1;
                        mode = .{ .kind = .type_expect };
                        stack[sp] = mode;
                    }
                } else if (py_punct[ch]) {
                    const start = i;
                    i += 1;
                    if (mode.kind == .root) {
                        while (i < n and py_punct[src[i]]) i += 1;
                    } else {
                        while (i < n) {
                            const b = src[i];
                            if (!py_punct[b] or b == '{' or b == '}') break;
                            i += 1;
                        }
                    }
                    e.emit(start, i, .punctuation);
                } else if (py_oper[ch] or ch == '-') {
                    const start = i;
                    i += 1;
                    while (i < n and py_oper[src[i]]) i += 1;
                    e.emit(start, i, .operator);
                } else {
                    i += 1;
                }
            },
        }
    }
}

const py_grammar = Grammar.init("py", &scanPython, &.{ "python", "python3" });

pub fn py() *const Grammar {
    return &py_grammar;
}
