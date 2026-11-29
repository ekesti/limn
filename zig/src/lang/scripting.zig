const std = @import("std");
const cursor = @import("../cursor.zig");
const engine = @import("../engine.zig");
const code = @import("code.zig");
const formats = @import("formats.zig");
const specs_gen = @import("specs_gen.zig");

const Emitter = engine.Emitter;
const Grammar = engine.Grammar;

fn canRubyPrecedeRegex(src: []const u8, pos: usize) bool {
    var p = pos;
    while (p > 0 and (src[p - 1] == ' ' or src[p - 1] == '\t')) p -= 1;
    if (p == 0) return true;
    const prev = src[p - 1];
    if (std.mem.indexOfScalar(u8, "\n\r([{,;:=~!&|?+-*%<>^", prev) != null) return true;
    if (!cursor.isIdentCont(prev)) return false;
    var start = p - 1;
    while (start > 0 and cursor.isIdentCont(src[start - 1])) start -= 1;
    const words = [_][]const u8{
        "return", "when",  "if",     "unless", "while", "until", "and",
        "or",     "not",   "in",     "then",   "else",  "elsif", "case",
        "do",     "begin", "rescue", "ensure", "yield", "raise",
    };
    const w = src[start..p];
    for (words) |item| {
        if (std.mem.eql(u8, w, item)) return true;
    }
    return false;
}

fn tryRubyCustom(src: []const u8, pos: usize, line_start: bool, e: *Emitter) usize {
    const n = src.len;
    if (src[pos] == '/') {
        if (canRubyPrecedeRegex(src, pos)) {
            return formats.trySlashRegex(src, pos, true, "imxouesn", e);
        }
        return 0;
    }
    if (line_start and std.mem.startsWith(u8, src[pos..], "=begin")) {
        var end = pos + 6;
        if (std.mem.indexOfPos(u8, src, end, "\n=end")) |idx| {
            end = std.mem.indexOfScalarPos(u8, src, idx + 5, '\n') orelse n;
        } else {
            end = n;
        }
        e.emit(pos, end, .comment);
        return end;
    }
    if (src[pos] == ':' and pos + 1 < n and cursor.isIdentStart(src[pos + 1])) {
        if (pos > 0 and cursor.isIdentCont(src[pos - 1])) return 0;
        var end = pos + 2;
        while (end < n and (cursor.isIdentCont(src[end]) or src[end] == '?' or src[end] == '!')) end += 1;
        e.emit(pos, end, .constant);
        return end;
    }
    return 0;
}

fn scanLuaLongBracket(src: []const u8, body_start: usize, eq: usize) usize {
    const n = src.len;
    var i = body_start;
    while (i < n) {
        const rel = std.mem.indexOfScalarPos(u8, src, i, ']') orelse return n;
        const p = rel + 1;
        if (p + eq < n and src[p + eq] == ']') {
            var match = true;
            for (0..eq) |k| {
                if (src[p + k] != '=') {
                    match = false;
                    break;
                }
            }
            if (match) return p + eq + 1;
        }
        i = p;
    }
    return n;
}

fn tryLuaCustom(src: []const u8, pos: usize, _: bool, e: *Emitter) usize {
    if (std.mem.startsWith(u8, src[pos..], "--[")) {
        var eq: usize = 0;
        var p = pos + 3;
        while (p < src.len and src[p] == '=') {
            eq += 1;
            p += 1;
        }
        if (p < src.len and src[p] == '[') {
            const end = scanLuaLongBracket(src, p + 1, eq);
            cursor.emitCommentWithTodo(src, pos, end, e);
            return end;
        }
    }
    if (src[pos] == '[') {
        var eq: usize = 0;
        var p = pos + 1;
        while (p < src.len and src[p] == '=') {
            eq += 1;
            p += 1;
        }
        if (p < src.len and src[p] == '[') {
            const end = scanLuaLongBracket(src, p + 1, eq);
            e.emit(pos, end, .string);
            return end;
        }
    }
    return 0;
}

fn isNixPathByte(c: u8) bool {
    return cursor.isIdentCont(c) or c == '/' or c == '.' or c == '-' or c == '+';
}

fn tryNixCustom(src: []const u8, pos: usize, _: bool, e: *Emitter) usize {
    const n = src.len;
    if (src[pos] == '\'' and pos + 1 < n and src[pos + 1] == '\'') {
        var i = pos + 2;
        var seg_start = pos;
        while (i < n) {
            if (src[i] == '\'' and i + 1 < n and src[i + 1] == '\'') {
                if (i + 2 < n and (src[i + 2] == '\'' or src[i + 2] == '$')) {
                    if (i > seg_start) e.emit(seg_start, i, .string);
                    e.emit(i, i + 3, .escape);
                    i += 3;
                    seg_start = i;
                    continue;
                }
                if (i + 2 < n and src[i + 2] == '\\') {
                    if (i > seg_start) e.emit(seg_start, i, .string);
                    const esc_end = @min(n, i + 4);
                    e.emit(i, esc_end, .escape);
                    i = esc_end;
                    seg_start = i;
                    continue;
                }
                i += 2;
                e.emit(seg_start, i, .string);
                return i;
            }
            if (src[i] == '$' and i + 1 < n and src[i + 1] == '{') {
                if (i > seg_start) e.emit(seg_start, i, .string);
                e.emit(i, i + 2, .keyword);
                var cur = cursor.Cursor.init(src, i + 2);
                const closed = cur.scanBalanced('{', '}', true);
                const expr_end = if (closed) cur.pos - 1 else cur.pos;
                e.embed(src, i + 2, expr_end, nix(), .plain);
                if (closed) e.emit(expr_end, cur.pos, .keyword);
                i = cur.pos;
                seg_start = i;
                continue;
            }
            i += 1;
        }
        e.emit(seg_start, n, .string);
        return n;
    }

    if (src[pos] == '<' and pos + 1 < n and cursor.isIdentStart(src[pos + 1])) {
        var end = pos + 1;
        while (end < n and (cursor.isIdentCont(src[end]) or src[end] == '-' or src[end] == '.' or src[end] == '/')) end += 1;
        if (end < n and src[end] == '>') {
            e.emit(pos, end + 1, .string);
            return end + 1;
        }
    }

    if (((src[pos] == '.' and pos + 1 < n and (src[pos + 1] == '/' or (src[pos + 1] == '.' and pos + 2 < n and src[pos + 2] == '/'))) or
        (src[pos] == '/' and (pos == 0 or src[pos - 1] == ' ' or src[pos - 1] == '\t' or src[pos - 1] == '\n' or src[pos - 1] == '=' or src[pos - 1] == '[' or src[pos - 1] == '('))) and
        pos + 1 < n and src[pos + 1] != '*' and src[pos + 1] != '/')
    {
        var end = pos + 1;
        while (end < n and isNixPathByte(src[end])) end += 1;
        if (end > pos + 1 and std.mem.indexOfScalar(u8, src[pos..end], '/') != null) {
            e.emit(pos, end, .string);
            return end;
        }
    }

    return 0;
}

const rb_grammar = code.makeCodeGrammar(specs_gen.spec_rb, &.{.{ .lead_bytes = "=:/", .scan = &tryRubyCustom }});
const lua_grammar = code.makeCodeGrammar(specs_gen.spec_lua, &.{.{ .lead_bytes = "-[", .scan = &tryLuaCustom }});
const nix_grammar = code.makeCodeGrammar(specs_gen.spec_nix, &.{.{ .lead_bytes = "'<./", .scan = &tryNixCustom }});

pub fn rb() *const Grammar {
    return &rb_grammar;
}
pub fn lua() *const Grammar {
    return &lua_grammar;
}
pub fn nix() *const Grammar {
    return &nix_grammar;
}
