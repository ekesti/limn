const std = @import("std");
const cursor = @import("../cursor.zig");
const engine = @import("../engine.zig");

const Emitter = engine.Emitter;
const Grammar = engine.Grammar;

fn isHexColor(s: []const u8) bool {
    switch (s.len) {
        3, 4, 6, 8 => {
            for (s) |c| {
                if (!cursor.isHexDigit(c)) return false;
            }
            return true;
        },
        else => return false,
    }
}

fn lookaheadCssColon(src: []const u8, pos_in: usize) bool {
    var pos = pos_in;
    while (pos < src.len and (src[pos] == ' ' or src[pos] == '\t')) pos += 1;
    return pos < src.len and src[pos] == ':' and (pos + 1 >= src.len or src[pos + 1] != ':');
}

fn scanStylesheet(comptime scss_mode: bool, src: []const u8, e: *Emitter) void {
    const n = src.len;
    var i: usize = 0;
    var brace_depth: usize = 0;

    while (i < n and !e.stopped()) {
        const ch = src[i];
        if (ch == ' ' or ch == '\t' or ch == '\n' or ch == '\r') {
            i += 1;
        } else if (ch == '/' and i + 1 < n and src[i + 1] == '*') {
            var cur = cursor.Cursor.init(src, i + 2);
            _ = cur.scanUntil("*/");
            e.emit(i, cur.pos, .comment);
            i = cur.pos;
        } else if (scss_mode and ch == '/' and i + 1 < n and src[i + 1] == '/') {
            const end = std.mem.indexOfScalarPos(u8, src, i + 2, '\n') orelse n;
            e.emit(i, end, .comment);
            i = end;
        } else if (ch == '"' or ch == '\'') {
            var cur = cursor.Cursor.init(src, i);
            cur.scanQuoted(ch, false, false);
            e.emit(i, cur.pos, .string);
            i = cur.pos;
        } else if (ch == '@') {
            const s = i;
            i += 1;
            while (i < n and (cursor.isIdentCont(src[i]) or src[i] == '-')) i += 1;
            e.emit(s, i, .keyword);
        } else if (scss_mode and ch == '$') {
            const s = i;
            i += 1;
            while (i < n and (cursor.isIdentCont(src[i]) or src[i] == '-')) i += 1;
            e.emit(s, i, .variable);
        } else if (ch == '#') {
            const s = i;
            i += 1;
            while (i < n and (cursor.isIdentCont(src[i]) or src[i] == '-')) i += 1;
            if (brace_depth > 0 and isHexColor(src[s + 1 .. i])) {
                e.emit(s, i, .number);
            } else {
                e.emit(s, i, .type);
            }
        } else if (ch == '{') {
            brace_depth += 1;
            e.emit(i, i + 1, .punctuation);
            i += 1;
        } else if (ch == '}') {
            if (brace_depth > 0) brace_depth -= 1;
            e.emit(i, i + 1, .punctuation);
            i += 1;
        } else if (ch == '(' or ch == ')' or ch == '[' or ch == ']' or ch == ',' or ch == ';' or ch == ':') {
            e.emit(i, i + 1, .punctuation);
            i += 1;
        } else if (cursor.isDigit(ch) or (ch == '.' and i + 1 < n and cursor.isDigit(src[i + 1]))) {
            const s = i;
            if (src[i] == '.') i += 1;
            while (i < n and (cursor.isDigit(src[i]) or src[i] == '.')) i += 1;
            while (i < n and ((src[i] >= 'a' and src[i] <= 'z') or src[i] == '%')) i += 1;
            e.emit(s, i, .number);
        } else if (ch == '!' and std.mem.startsWith(u8, src[i..], "!important")) {
            e.emit(i, i + 10, .keyword);
            i += 10;
        } else if (ch == '.' and i + 1 < n and (cursor.isIdentStart(src[i + 1]) or src[i + 1] == '-')) {
            const s = i;
            i += 1;
            while (i < n and (cursor.isIdentCont(src[i]) or src[i] == '-')) i += 1;
            e.emit(s, i, .type);
        } else if (cursor.isIdentStart(ch) or ch == '-') {
            const s = i;
            i += 1;
            while (i < n and (cursor.isIdentCont(src[i]) or src[i] == '-')) i += 1;
            if (i < n and src[i] == '(') {
                e.emit(s, i, .func);
            } else if (brace_depth > 0 and lookaheadCssColon(src, i)) {
                e.emit(s, i, .property);
            } else {
                const w = src[s..i];
                if (std.mem.eql(u8, w, "inherit") or std.mem.eql(u8, w, "initial") or
                    std.mem.eql(u8, w, "unset") or std.mem.eql(u8, w, "none") or std.mem.eql(u8, w, "auto"))
                {
                    e.emit(s, i, .constant);
                }
            }
        } else {
            i += 1;
        }
    }
}

fn scanCss(src: []const u8, e: *Emitter) void {
    scanStylesheet(false, src, e);
}

fn scanScss(src: []const u8, e: *Emitter) void {
    scanStylesheet(true, src, e);
}

const css_grammar = Grammar.init("css", &scanCss, &.{});
const scss_grammar = Grammar.init("scss", &scanScss, &.{ "sass", "less" });

pub fn css() *const Grammar {
    return &css_grammar;
}
pub fn scss() *const Grammar {
    return &scss_grammar;
}
