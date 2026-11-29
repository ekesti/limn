const std = @import("std");
const cursor = @import("../cursor.zig");
const engine = @import("../engine.zig");

const Emitter = engine.Emitter;
const Grammar = engine.Grammar;

fn isHexOrNumByte(c: u8) bool {
    return (c >= '0' and c <= '9') or (c >= 'a' and c <= 'f') or (c >= 'A' and c <= 'F') or
        c == '.' or c == 'x' or c == 'X' or c == '+' or c == '-' or c == '_';
}

fn scanJsonString(src: []const u8, start: usize, quote: u8, expect_key: bool, e: *Emitter) usize {
    const n = src.len;
    var end = start + 1;
    var has_escape = false;
    while (end < n) {
        const c = src[end];
        if (c == '\\') {
            has_escape = true;
            end += 2;
            continue;
        }
        if (c == quote) {
            end += 1;
            break;
        }
        if (c == '\n') break;
        end += 1;
    }
    if (end > n) end = n;

    var k = end;
    while (k < n and (src[k] == ' ' or src[k] == '\t')) k += 1;
    const kind: engine.TokenKind = if (expect_key or (k < n and src[k] == ':')) .property else .string;

    if (!has_escape) {
        e.emit(start, end, kind);
        return end;
    }

    var seg = start;
    var j = start + 1;
    while (j < end - 1 or (j < end and src[end - 1] != quote)) {
        if (src[j] == '\\') {
            if (j > seg) e.emit(seg, j, kind);
            var esc_end = j + 2;
            if (j + 1 < end and src[j + 1] == 'u') {
                esc_end = @min(j + 6, end);
            } else if (esc_end > end) {
                esc_end = end;
            }
            e.emit(j, esc_end, .escape);
            j = esc_end;
            seg = j;
            continue;
        }
        j += 1;
    }
    if (seg < end) e.emit(seg, end, kind);
    return end;
}

fn scanJson(src: []const u8, e: *Emitter) void {
    const n = src.len;
    var i: usize = 0;
    var obj_stack: [64]bool = @splat(false);
    var depth: usize = 0;
    var expect_key = false;
    while (i < n and !e.stopped()) {
        const ch = src[i];
        if (ch == ' ' or ch == '\t' or ch == '\n' or ch == '\r') {
            i += 1;
            while (i < n and (src[i] == ' ' or src[i] == '\t' or src[i] == '\n' or src[i] == '\r')) i += 1;
        } else if (ch == '/' and i + 1 < n and src[i + 1] == '/') {
            const end = std.mem.indexOfScalarPos(u8, src, i + 2, '\n') orelse n;
            e.emit(i, end, .comment);
            i = end;
        } else if (ch == '/' and i + 1 < n and src[i + 1] == '*') {
            var cur = cursor.Cursor.init(src, i + 2);
            _ = cur.scanUntil("*/");
            e.emit(i, cur.pos, .comment);
            i = cur.pos;
        } else if (ch == '"' or ch == '\'') {
            i = scanJsonString(src, i, ch, expect_key, e);
            expect_key = false;
        } else if (ch == '-' or (ch >= '0' and ch <= '9')) {
            const start = i;
            if (ch == '-') i += 1;
            while (i < n and isHexOrNumByte(src[i])) i += 1;
            if (i > start + 1 or (ch >= '0' and ch <= '9')) {
                e.emit(start, i, .number);
            } else {
                e.emit(start, i, .operator);
            }
            expect_key = false;
        } else if (ch == '{' or ch == '}' or ch == '[' or ch == ']' or ch == ':' or ch == ',') {
            e.emit(i, i + 1, .punctuation);
            switch (ch) {
                '{' => {
                    if (depth < obj_stack.len) obj_stack[depth] = true;
                    depth += 1;
                    expect_key = true;
                },
                '[' => {
                    if (depth < obj_stack.len) obj_stack[depth] = false;
                    depth += 1;
                    expect_key = false;
                },
                '}', ']' => {
                    depth -|= 1;
                    expect_key = false;
                },
                ':' => expect_key = false,
                ',' => expect_key = depth > 0 and depth <= obj_stack.len and obj_stack[depth - 1],
                else => {},
            }
            i += 1;
        } else if (cursor.isIdentStart(ch)) {
            const start = i;
            i += 1;
            while (i < n and (cursor.isIdentCont(src[i]) or src[i] == '-')) i += 1;
            const w = src[start..i];
            var k = i;
            while (k < n and (src[k] == ' ' or src[k] == '\t')) k += 1;
            if (k < n and src[k] == ':') {
                e.emit(start, i, .property);
            } else if (std.mem.eql(u8, w, "true") or std.mem.eql(u8, w, "false") or
                std.mem.eql(u8, w, "null") or std.mem.eql(u8, w, "Infinity") or std.mem.eql(u8, w, "NaN"))
            {
                e.emit(start, i, .constant);
            } else if (expect_key) {
                e.emit(start, i, .property);
            }
            expect_key = false;
        } else {
            i += 1;
        }
    }
}

const json_grammar = Grammar.init("json", &scanJson, &.{ "jsonc", "json5", "jsonl", "ndjson" });

pub fn json() *const Grammar {
    return &json_grammar;
}
