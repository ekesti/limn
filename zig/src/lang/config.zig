const std = @import("std");
const cursor = @import("../cursor.zig");
const engine = @import("../engine.zig");
const shared = @import("shared.zig");

const Emitter = engine.Emitter;
const Grammar = engine.Grammar;

fn scanToml(src: []const u8, e: *Emitter) void {
    const n = src.len;
    var i: usize = 0;
    var line_start = true;
    var expect_val = false;

    while (i < n and !e.stopped()) {
        const ch = src[i];
        if (ch == '\n') {
            line_start = true;
            expect_val = false;
            i += 1;
        } else if (ch == ' ' or ch == '\t' or ch == '\r') {
            i += 1;
        } else if (ch == '#') {
            const end = std.mem.indexOfScalarPos(u8, src, i + 1, '\n') orelse n;
            cursor.emitCommentWithTodo(src, i, end, e);
            i = end;
        } else if (line_start and !expect_val and ch == '[') {
            var end = i + 1;
            while (end < n and src[end] != '\n' and src[end] != '#') end += 1;
            while (end > i and (src[end - 1] == ' ' or src[end - 1] == '\t')) end -= 1;
            e.emit(i, end, .section);
            i = end;
            line_start = false;
        } else if (ch == '"' or ch == '\'') {
            const raw = ch == '\'';
            const triple = i + 2 < n and src[i + 1] == ch and src[i + 2] == ch;
            const start = i;
            if (triple) {
                i += 3;
                const close_seq = src[start .. start + 3];
                if (std.mem.indexOfPos(u8, src, i, close_seq)) |idx| {
                    i = idx + 3;
                } else {
                    i = n;
                }
            } else {
                var cur = cursor.Cursor.init(src, i);
                cur.scanQuoted(ch, false, raw);
                i = cur.pos;
            }
            e.emit(start, i, if (expect_val) .string else .property);
            line_start = false;
        } else if (ch == '=') {
            e.emit(i, i + 1, .operator);
            i += 1;
            expect_val = true;
            line_start = false;
        } else if (ch == '{' or ch == '}' or ch == '[' or ch == ']' or ch == ',' or ch == '.') {
            e.emit(i, i + 1, .punctuation);
            i += 1;
            line_start = false;
        } else if (expect_val and cursor.isDigit(ch)) {
            const s = i;
            while (i < n and (cursor.isDigit(src[i]) or src[i] == '.' or src[i] == '_' or src[i] == '-' or
                src[i] == ':' or src[i] == 'T' or src[i] == 'Z' or src[i] == '+' or src[i] == 'x' or
                src[i] == 'o' or src[i] == 'b' or (src[i] >= 'a' and src[i] <= 'f') or (src[i] >= 'A' and src[i] <= 'F')))
            {
                i += 1;
            }
            e.emit(s, i, .number);
            line_start = false;
        } else if (expect_val and (ch == '+' or ch == '-') and i + 1 < n and cursor.isDigit(src[i + 1])) {
            const s = i;
            i += 1;
            while (i < n and (cursor.isDigit(src[i]) or src[i] == '.' or src[i] == '_' or src[i] == 'e' or src[i] == 'E')) i += 1;
            e.emit(s, i, .number);
            line_start = false;
        } else if (cursor.isIdentStart(ch) or (!expect_val and cursor.isDigit(ch))) {
            const s = i;
            i += 1;
            while (i < n and (cursor.isIdentCont(src[i]) or src[i] == '-')) i += 1;
            const w = src[s..i];
            if (!expect_val) {
                e.emit(s, i, .property);
            } else if (std.mem.eql(u8, w, "true") or std.mem.eql(u8, w, "false")) {
                e.emit(s, i, .constant);
            } else if (std.mem.eql(u8, w, "inf") or std.mem.eql(u8, w, "nan")) {
                e.emit(s, i, .number);
            }
            line_start = false;
        } else {
            i += 1;
            line_start = false;
        }
    }
}

fn scanIni(src: []const u8, e: *Emitter) void {
    const n = src.len;
    var pos: usize = 0;
    while (pos < n and !e.stopped()) {
        const nl = std.mem.indexOfScalarPos(u8, src, pos, '\n');
        const end = nl orelse n;
        var i = pos;
        while (i < end and (src[i] == ' ' or src[i] == '\t')) i += 1;
        if (i < end) {
            if (src[i] == '#' or src[i] == ';') {
                cursor.emitCommentWithTodo(src, i, end, e);
            } else if (src[i] == '[') {
                e.emit(i, end, .section);
            } else if (std.mem.indexOfAny(u8, src[i..end], "=:")) |eq_rel| {
                if (eq_rel > 0) {
                    const sep = i + eq_rel;
                    var key_end = sep;
                    while (key_end > i and (src[key_end - 1] == ' ' or src[key_end - 1] == '\t')) key_end -= 1;
                    e.emit(i, key_end, .property);
                    e.emit(sep, sep + 1, .operator);
                    var val = sep + 1;
                    while (val < end and (src[val] == ' ' or src[val] == '\t')) val += 1;
                    if (val < end) {
                        if (src[val] == '"' or src[val] == '\'') {
                            e.emit(val, end, .string);
                        } else {
                            const w = std.mem.trim(u8, src[val..end], " \t\n\r");
                            if (std.mem.eql(u8, w, "true") or std.mem.eql(u8, w, "false") or
                                std.mem.eql(u8, w, "yes") or std.mem.eql(u8, w, "no") or
                                std.mem.eql(u8, w, "on") or std.mem.eql(u8, w, "off"))
                            {
                                e.emit(val, val + w.len, .constant);
                            } else if (shared.looksLikeNumber(w)) {
                                e.emit(val, val + w.len, .number);
                            } else {
                                e.emit(val, end, .string);
                            }
                        }
                    }
                }
            }
        }
        if (nl == null) break;
        pos = end + 1;
    }
}

const toml_grammar = Grammar.init("toml", &scanToml, &.{});
const ini_grammar = Grammar.init("ini", &scanIni, &.{ "conf", "cfg", "properties", "dotenv", "env" });

pub fn toml() *const Grammar {
    return &toml_grammar;
}
pub fn ini() *const Grammar {
    return &ini_grammar;
}
