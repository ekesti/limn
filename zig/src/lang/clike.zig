const std = @import("std");
const cursor = @import("../cursor.zig");
const engine = @import("../engine.zig");
const code = @import("code.zig");
const shared = @import("shared.zig");
const specs_gen = @import("specs_gen.zig");

const Emitter = engine.Emitter;
const Grammar = engine.Grammar;

fn scanCPreprocessor(src: []const u8, pos: usize, self: *const Grammar, e: *Emitter) usize {
    var end = std.mem.indexOfScalarPos(u8, src, pos + 1, '\n') orelse src.len;
    while (end < src.len and end > pos and src[end - 1] == '\\') {
        if (std.mem.indexOfScalarPos(u8, src, end + 1, '\n')) |next_nl| {
            end = next_nl;
        } else {
            end = src.len;
            break;
        }
    }

    var cur = pos + 1;
    while (cur < end and (src[cur] == ' ' or src[cur] == '\t')) cur += 1;
    const kw_start = cur;
    while (cur < end and cursor.isIdentCont(src[cur])) cur += 1;
    if (cur > kw_start) {
        e.emit(pos, cur, .keyword);
        if (std.mem.eql(u8, src[kw_start..cur], "include")) {
            var rest = cur;
            while (rest < end and (src[rest] == ' ' or src[rest] == '\t')) rest += 1;
            if (rest < end and src[rest] == '<') {
                if (std.mem.indexOfScalar(u8, src[rest..end], '>')) |close_idx| {
                    e.emit(rest, rest + close_idx + 1, .string);
                    return end;
                }
            }
        }
    } else {
        e.emit(pos, pos + 1, .keyword);
    }
    if (cur < end) {
        e.embed(src, cur, end, self, .plain);
    }
    return end;
}

fn cHook(comptime self_fn: fn () *const Grammar) code.CustomHook {
    const Wrapper = struct {
        fn scan(src: []const u8, pos: usize, line_start: bool, e: *Emitter) usize {
            if (!line_start) return 0;
            return scanCPreprocessor(src, pos, self_fn(), e);
        }
    };
    return .{ .lead_bytes = "#", .scan = &Wrapper.scan };
}

fn tryCppRawString(src: []const u8, pos: usize, _: bool, e: *Emitter) usize {
    if (src[pos] != 'R' or pos + 1 >= src.len or src[pos + 1] != '"') return 0;
    const paren_pos = std.mem.indexOfScalarPos(u8, src, pos + 2, '(') orelse return 0;
    const paren_len = paren_pos - (pos + 2);
    if (paren_len > 16) return 0;
    const delim = src[pos + 2 .. paren_pos];
    if (std.mem.indexOfAny(u8, delim, " \t\n\r\\)") != null) return 0;

    var close_buf: [18]u8 = undefined;
    close_buf[0] = ')';
    @memcpy(close_buf[1..][0..delim.len], delim);
    close_buf[1 + delim.len] = '"';
    const close_seq = close_buf[0 .. delim.len + 2];

    const body_start = paren_pos + 1;
    if (std.mem.indexOfPos(u8, src, body_start, close_seq)) |idx| {
        const end = idx + close_seq.len;
        e.emit(pos, end, .string);
        return end;
    }
    e.emit(pos, src.len, .string);
    return src.len;
}

fn tryRustString(src: []const u8, pos: usize, _: bool, e: *Emitter) usize {
    const n = src.len;
    var p = pos;
    switch (src[p]) {
        'b', 'c' => {
            p += 1;
            if (p < n and src[p] == 'r') p += 1;
        },
        'r' => p += 1,
        else => {},
    }
    if (p >= n) return 0;
    if (src[pos] != 'r' and p == pos + 1 and src[p] == '"') {
        return shared.scanStringDelim(src, pos, p + 1, "\"", true, false, true, e);
    }
    if (src[p] == '"') {
        return shared.scanStringDelim(src, pos, p + 1, "\"", true, true, false, e);
    }
    if (src[p] == '#') {
        var hashes: usize = 0;
        while (p < n and src[p] == '#') {
            hashes += 1;
            p += 1;
        }
        if (p < n and src[p] == '"') {
            var i = p + 1;
            while (i < n) {
                if (std.mem.indexOfScalarPos(u8, src, i, '"')) |q_rel| {
                    const q_pos = q_rel + 1;
                    if (q_pos + hashes <= n) {
                        var match = true;
                        for (0..hashes) |k| {
                            if (src[q_pos + k] != '#') {
                                match = false;
                                break;
                            }
                        }
                        if (match) {
                            const end = q_pos + hashes;
                            e.emit(pos, end, .string);
                            return end;
                        }
                    }
                    i = q_pos;
                    continue;
                }
                break;
            }
            e.emit(pos, n, .string);
            return n;
        }
    }
    return 0;
}

fn scanRustLifetimeOrChar(src: []const u8, pos: usize, _: bool, e: *Emitter) usize {
    const n = src.len;
    if (pos + 1 >= n) {
        e.emit(pos, n, .punctuation);
        return n;
    }
    const next = src[pos + 1];
    if (next == '\\') {
        const esc_end = cursor.scanEscape(src, pos + 1);
        if (esc_end < n and src[esc_end] == '\'') {
            const end = esc_end + 1;
            e.emit(pos, pos + 1, .string);
            e.emit(pos + 1, esc_end, .escape);
            e.emit(esc_end, end, .string);
            return end;
        }
        return shared.scanStringDelim(src, pos, pos + 1, "'", false, false, true, e);
    }
    var k: usize = 1;
    while (k <= 4 and pos + 1 + k < n) : (k += 1) {
        if (src[pos + 1 + k] == '\n') break;
        if (src[pos + 1 + k] == '\'') {
            const end = pos + 2 + k;
            e.emit(pos, end, .string);
            return end;
        }
    }
    if (cursor.isIdentStart(next)) {
        var end = pos + 2;
        while (end < n and cursor.isIdentCont(src[end])) end += 1;
        if (std.mem.eql(u8, src[pos + 1 .. end], "static")) {
            e.emit(pos, end, .keyword);
        } else {
            e.emit(pos, end, .type);
        }
        return end;
    }
    e.emit(pos, pos + 1, .punctuation);
    return pos + 1;
}

fn tryRustCustom(src: []const u8, pos: usize, _: bool, e: *Emitter) usize {
    const n = src.len;
    if (src[pos] == '#' and pos + 1 < n and (src[pos + 1] == '[' or (src[pos + 1] == '!' and pos + 2 < n and src[pos + 2] == '['))) {
        var cur = cursor.Cursor.init(src, pos + 1);
        if (cur.peek() == '!') cur.pos += 1;
        cur.pos += 1;
        _ = cur.scanBalanced('[', ']', true);
        e.emit(pos, cur.pos, .variable);
        return cur.pos;
    }
    return 0;
}

fn tryZigCustom(src: []const u8, pos: usize, _: bool, e: *Emitter) usize {
    const n = src.len;
    if (src[pos] == '\\' and pos + 1 < n and src[pos + 1] == '\\') {
        const end = std.mem.indexOfScalarPos(u8, src, pos + 2, '\n') orelse n;
        e.emit(pos, end, .string);
        return end;
    }
    if (src[pos] == '@' and pos + 1 < n and cursor.isIdentStart(src[pos + 1])) {
        var end = pos + 2;
        while (end < n and cursor.isIdentCont(src[end])) end += 1;
        e.emit(pos, end, .func);
        return end;
    }
    return 0;
}

fn tryPhpTag(src: []const u8, pos: usize, _: bool, e: *Emitter) usize {
    if (std.mem.startsWith(u8, src[pos..], "<?php")) {
        e.emit(pos, pos + 5, .keyword);
        return pos + 5;
    }
    if (std.mem.startsWith(u8, src[pos..], "<?=")) {
        e.emit(pos, pos + 3, .keyword);
        return pos + 3;
    }
    if (std.mem.startsWith(u8, src[pos..], "?>")) {
        e.emit(pos, pos + 2, .keyword);
        return pos + 2;
    }
    return 0;
}

const c_grammar = code.makeCodeGrammar(specs_gen.spec_c, &.{cHook(c)});
const cpp_grammar = code.makeCodeGrammar(specs_gen.spec_cpp, &.{
    cHook(cpp),
    .{ .lead_bytes = "R", .scan = &tryCppRawString },
});
const cs_grammar = code.makeCodeGrammar(specs_gen.spec_cs, &.{cHook(cs)});
const glsl_grammar = code.makeCodeGrammar(specs_gen.spec_glsl, &.{cHook(glsl)});
const rs_grammar = code.makeCodeGrammar(specs_gen.spec_rs, &.{
    .{ .lead_bytes = "#", .scan = &tryRustCustom },
    .{ .lead_bytes = "rbc", .scan = &tryRustString },
    .{ .lead_bytes = "'", .scan = &scanRustLifetimeOrChar },
});
const zig_grammar = code.makeCodeGrammar(specs_gen.spec_zig, &.{
    .{ .lead_bytes = "\\@", .scan = &tryZigCustom },
});
const php_grammar = code.makeCodeGrammar(specs_gen.spec_php, &.{
    .{ .lead_bytes = "<?", .scan = &tryPhpTag },
});

pub fn c() *const Grammar {
    return &c_grammar;
}
pub fn cpp() *const Grammar {
    return &cpp_grammar;
}
pub fn cs() *const Grammar {
    return &cs_grammar;
}
pub fn glsl() *const Grammar {
    return &glsl_grammar;
}
pub fn rs() *const Grammar {
    return &rs_grammar;
}
pub fn zig() *const Grammar {
    return &zig_grammar;
}
pub fn php() *const Grammar {
    return &php_grammar;
}
