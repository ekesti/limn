const std = @import("std");
const cursor = @import("../cursor.zig");
const engine = @import("../engine.zig");
const shared = @import("shared.zig");

const Emitter = engine.Emitter;
const Grammar = engine.Grammar;

fn findYamlKeyColon(src: []const u8, start: usize, end: usize) ?usize {
    var i = start;
    while (i < end) : (i += 1) {
        if (src[i] == '#' and i > start and src[i - 1] == ' ') return null;
        if (src[i] == ':' and (i + 1 == end or src[i + 1] == ' ' or src[i + 1] == '\t')) return i;
    }
    return null;
}

fn isYamlConstant(w: []const u8) bool {
    const words = [_][]const u8{ "true", "false", "yes", "no", "on", "off", "null", "~", "True", "False", "Null", "TRUE", "FALSE", "NULL" };
    for (words) |item| {
        if (std.mem.eql(u8, w, item)) return true;
    }
    return false;
}

fn emitYamlScalar(src: []const u8, s: usize, val_end: usize, e: *Emitter) void {
    const w = src[s..val_end];
    if (isYamlConstant(w)) {
        e.emit(s, val_end, .constant);
    } else if (shared.looksLikeNumber(w)) {
        e.emit(s, val_end, .number);
    } else {
        e.emit(s, val_end, .string);
    }
}

fn scanYamlValue(src: []const u8, start: usize, end: usize, e: *Emitter) void {
    var i = start;
    var flow: usize = 0;
    while (i < end and !e.stopped()) {
        const ch = src[i];
        if (ch == ' ' or ch == '\t') {
            i += 1;
        } else if (ch == '#' and (i == start or src[i - 1] == ' ' or src[i - 1] == '\t')) {
            cursor.emitCommentWithTodo(src, i, end, e);
            return;
        } else if (ch == '"' or ch == '\'') {
            var cur = cursor.Cursor.init(src[0..end], i);
            cur.scanQuoted(ch, false, ch == '\'');
            var k = cur.pos;
            while (k < end and (src[k] == ' ' or src[k] == '\t')) k += 1;
            if (k < end and src[k] == ':' and (k + 1 == end or src[k + 1] == ' ' or (flow > 0 and (src[k + 1] == '\t' or src[k + 1] == ',' or src[k + 1] == ']' or src[k + 1] == '}')))) {
                e.emit(i, cur.pos, .property);
            } else {
                e.emit(i, cur.pos, .string);
            }
            i = cur.pos;
        } else if (ch == '&' or ch == '*') {
            const s = i;
            i += 1;
            while (i < end and src[i] != ' ' and src[i] != '\t' and src[i] != ',' and src[i] != ']' and src[i] != '}') i += 1;
            e.emit(s, i, .variable);
        } else if (ch == '!' and i + 1 < end) {
            const s = i;
            i += 1;
            while (i < end and src[i] != ' ' and src[i] != '\t' and (flow == 0 or (src[i] != ',' and src[i] != ']' and src[i] != '}'))) i += 1;
            e.emit(s, i, .type);
        } else if (ch == '[' or ch == '{') {
            e.emit(i, i + 1, .punctuation);
            flow += 1;
            i += 1;
        } else if (ch == ']' or ch == '}') {
            e.emit(i, i + 1, .punctuation);
            if (flow > 0) flow -= 1;
            i += 1;
        } else if (ch == ',' or ch == ':') {
            e.emit(i, i + 1, .punctuation);
            i += 1;
        } else if (flow == 0 and (ch == '|' or ch == '>')) {
            if (i == start or src[i - 1] == ' ' or src[i - 1] == '\t') {
                e.emit(i, i + 1, .operator);
            }
            i += 1;
        } else {
            const s = i;
            var is_key = false;
            if (flow == 0) {
                while (i < end) {
                    if (src[i] == '#' and (src[i - 1] == ' ' or src[i - 1] == '\t')) break;
                    i += 1;
                }
            } else {
                while (i < end) {
                    const b = src[i];
                    if (b == ',' or b == ']' or b == '}') break;
                    if (b == '#' and (src[i - 1] == ' ' or src[i - 1] == '\t')) break;
                    if (b == ':' and (i + 1 == end or src[i + 1] == ' ' or src[i + 1] == '\t' or src[i + 1] == ',' or src[i + 1] == ']' or src[i + 1] == '}')) {
                        is_key = true;
                        break;
                    }
                    i += 1;
                }
            }
            var val_end = i;
            while (val_end > s and (src[val_end - 1] == ' ' or src[val_end - 1] == '\t')) val_end -= 1;
            if (val_end > s) {
                if (is_key) {
                    e.emit(s, val_end, .property);
                } else {
                    emitYamlScalar(src, s, val_end, e);
                }
            }
        }
    }
}

fn scanYamlLine(src: []const u8, start: usize, end: usize, e: *Emitter) void {
    var i = start;
    while (i < end and (src[i] == ' ' or src[i] == '\t')) i += 1;
    if (i >= end) return;
    if (src[i] == '#') {
        cursor.emitCommentWithTodo(src, i, end, e);
        return;
    }
    if (i == start and (std.mem.startsWith(u8, src[i..end], "---") or std.mem.startsWith(u8, src[i..end], "..."))) {
        const rest = i + 3;
        if (rest == end or src[rest] == ' ') {
            e.emit(i, rest, .section);
            if (rest < end) scanYamlValue(src, rest, end, e);
            return;
        }
    }
    if (src[i] == '-' and (i + 1 == end or src[i + 1] == ' ')) {
        e.emit(i, i + 1, .operator);
        i += 1;
        while (i < end and (src[i] == ' ' or src[i] == '\t')) i += 1;
        if (i >= end) return;
    }

    if (src[i] != '"' and src[i] != '\'' and src[i] != '[' and src[i] != '{') {
        if (findYamlKeyColon(src, i, end)) |colon| {
            var key_end = colon;
            while (key_end > i and (src[key_end - 1] == ' ' or src[key_end - 1] == '\t')) key_end -= 1;
            if (key_end > i) e.emit(i, key_end, .property);
            e.emit(colon, colon + 1, .punctuation);
            scanYamlValue(src, colon + 1, end, e);
            return;
        }
    }

    scanYamlValue(src, i, end, e);
}

fn scanYaml(src: []const u8, e: *Emitter) void {
    const n = src.len;
    var pos: usize = 0;
    while (pos < n and !e.stopped()) {
        const nl = std.mem.indexOfScalarPos(u8, src, pos, '\n');
        const line_end = nl orelse n;
        scanYamlLine(src, pos, line_end, e);
        if (nl == null) break;
        pos = line_end + 1;
    }
}

const yaml_grammar = Grammar.init("yaml", &scanYaml, &.{"yml"});

pub fn yaml() *const Grammar {
    return &yaml_grammar;
}
