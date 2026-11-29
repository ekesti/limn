const std = @import("std");
const cursor = @import("../cursor.zig");
const engine = @import("../engine.zig");

const Emitter = engine.Emitter;
const Grammar = engine.Grammar;

fn firstWord(s: []const u8) []const u8 {
    var i: usize = 0;
    while (i < s.len and (s[i] == ' ' or s[i] == '\t')) i += 1;
    const start = i;
    while (i < s.len and s[i] != ' ' and s[i] != '\t' and s[i] != '\r') i += 1;
    return s[start..i];
}

const FenceOpen = struct {
    fence_char: u8,
    fence_len: usize,
    info_start: usize,
    info_end: usize,
    line_end: usize,
};

fn matchFenceOpen(src: []const u8, pos: usize) ?FenceOpen {
    const n = src.len;
    var i = pos;
    const max_indent = @min(n, pos + 3);
    while (i < max_indent and src[i] == ' ') i += 1;
    if (i >= n or (src[i] != '`' and src[i] != '~')) return null;

    const fc = src[i];
    const start = i;
    while (i < n and src[i] == fc) i += 1;
    if (i - start < 3) return null;

    const le = std.mem.indexOfScalarPos(u8, src, i, '\n') orelse n;
    if (fc == '`' and std.mem.indexOfScalar(u8, src[i..le], '`') != null) return null;

    return .{
        .fence_char = fc,
        .fence_len = i - start,
        .info_start = i,
        .info_end = le,
        .line_end = le,
    };
}

const FenceClose = struct {
    body_end: usize,
    close_start: usize,
    close_end: usize,
};

fn findFenceClose(src: []const u8, start: usize, fence_char: u8, min_len: usize) FenceClose {
    const n = src.len;
    var pos = start;
    while (pos < n) {
        const le = std.mem.indexOfScalarPos(u8, src, pos, '\n') orelse n;
        var i = pos;
        const max_indent = @min(le, pos + 3);
        while (i < max_indent and src[i] == ' ') i += 1;
        var cnt: usize = 0;
        while (i + cnt < le and src[i + cnt] == fence_char) cnt += 1;
        if (cnt >= min_len and std.mem.trim(u8, src[i + cnt .. le], " \t\r\n").len == 0) {
            return .{ .body_end = pos, .close_start = pos, .close_end = le };
        }
        if (le == n) break;
        pos = le + 1;
    }
    return .{ .body_end = n, .close_start = n, .close_end = n };
}

fn isThematicBreak(line: []const u8) bool {
    if (line.len < 3) return false;
    const ch = line[0];
    if (ch != '-' and ch != '*' and ch != '_') return false;
    var count: usize = 0;
    for (line) |b| {
        if (b == ch) {
            count += 1;
        } else if (b != ' ' and b != '\t') {
            return false;
        }
    }
    return count >= 3;
}

fn scanMarkdownLine(src: []const u8, start: usize, end: usize, e: *Emitter) void {
    var i = start;
    const max_indent = @min(end, start + 3);
    while (i < max_indent and src[i] == ' ') i += 1;
    if (i >= end) return;

    if (src[i] == '#') {
        var h = i;
        const max_h = @min(end, i + 6);
        while (h < max_h and src[h] == '#') h += 1;
        if (h == end or src[h] == ' ' or src[h] == '\t') {
            e.emit(i, end, .section);
            return;
        }
    }

    if (isThematicBreak(src[i..end])) {
        e.emit(i, end, .comment);
        return;
    }

    if (src[i] == '>') {
        e.emit(i, end, .comment);
        return;
    }

    if ((src[i] == '-' or src[i] == '*' or src[i] == '+') and i + 1 < end and src[i + 1] == ' ') {
        e.emit(i, i + 1, .operator);
        i += 2;
    } else if (cursor.isDigit(src[i])) {
        var d = i;
        while (d < end and cursor.isDigit(src[d])) d += 1;
        if (d + 1 < end and (src[d] == '.' or src[d] == ')') and src[d + 1] == ' ') {
            e.emit(i, d + 1, .operator);
            i = d + 2;
        }
    }

    while (i < end and !e.stopped()) {
        const ch = src[i];
        switch (ch) {
            '\\' => {
                if (i + 1 < end) {
                    e.emit(i, i + 2, .escape);
                    i += 2;
                } else {
                    i += 1;
                }
            },
            '`' => {
                var ticks: usize = 0;
                while (i + ticks < end and src[i + ticks] == '`') ticks += 1;
                const close_seq = src[i .. i + ticks];
                if (std.mem.indexOfPos(u8, src[0..end], i + ticks, close_seq)) |close_start| {
                    const ce = close_start + ticks;
                    e.emit(i, ce, .string);
                    i = ce;
                } else if (i + ticks < end) {
                    e.emit(i, end, .string);
                    i = end;
                } else {
                    i += ticks;
                }
            },
            '*' => {
                if (i + 1 < end and src[i + 1] == '*') {
                    if (std.mem.indexOfPos(u8, src[0..end], i + 2, "**")) |close_start| {
                        if (close_start > i + 2) {
                            e.emit(i, close_start + 2, .keyword);
                            i = close_start + 2;
                            continue;
                        }
                    }
                    if (i + 2 < end and src[i + 2] != ' ' and src[i + 2] != '\t' and src[i + 2] != '*') {
                        e.emit(i, end, .keyword);
                        i = end;
                        continue;
                    }
                }
                if (std.mem.indexOfScalarPos(u8, src[0..end], i + 1, '*')) |close_start| {
                    if (close_start > i + 1) {
                        e.emit(i, close_start + 1, .type);
                        i = close_start + 1;
                        continue;
                    }
                }
                i += 1;
            },
            '~' => {
                if (i + 1 < end and src[i + 1] == '~') {
                    if (std.mem.indexOfPos(u8, src[0..end], i + 2, "~~")) |close_start| {
                        if (close_start > i + 2) {
                            e.emit(i, close_start + 2, .deleted);
                            i = close_start + 2;
                            continue;
                        }
                    }
                    if (i + 2 < end and src[i + 2] != ' ' and src[i + 2] != '\t' and src[i + 2] != '~') {
                        e.emit(i, end, .deleted);
                        i = end;
                        continue;
                    }
                }
                i += 1;
            },
            '[' => {
                if (std.mem.indexOfScalarPos(u8, src[0..end], i + 1, ']')) |close_bracket| {
                    if (close_bracket + 1 < end and src[close_bracket + 1] == '(') {
                        if (std.mem.indexOfScalarPos(u8, src[0..end], close_bracket + 2, ')')) |close_paren| {
                            e.emit(i, close_bracket + 1, .func);
                            e.emit(close_bracket + 1, close_bracket + 2, .punctuation);
                            e.emit(close_bracket + 2, close_paren, .string);
                            e.emit(close_paren, close_paren + 1, .punctuation);
                            i = close_paren + 1;
                            continue;
                        }
                        e.emit(i, close_bracket + 1, .func);
                        e.emit(close_bracket + 1, close_bracket + 2, .punctuation);
                        if (close_bracket + 2 < end) e.emit(close_bracket + 2, end, .string);
                        i = end;
                        continue;
                    }
                }
                i += 1;
            },
            else => i += 1,
        }
    }
}

fn scanMarkdown(src: []const u8, e: *Emitter) void {
    const n = src.len;
    var pos: usize = 0;
    while (pos < n and !e.stopped()) {
        if (matchFenceOpen(src, pos)) |fence| {
            e.emit(pos, fence.info_start, .keyword);
            const lang_name = firstWord(src[fence.info_start..fence.info_end]);
            if (fence.info_end > fence.info_start) {
                e.emit(fence.info_start, fence.info_end, .type);
            }

            var body_start = fence.line_end;
            if (body_start < n and src[body_start] == '\n') body_start += 1;

            const close = findFenceClose(src, body_start, fence.fence_char, fence.fence_len);
            if (close.body_end > body_start) {
                if (lang_name.len > 0) {
                    e.embed(src, body_start, close.body_end, e.lookup(lang_name), .plain);
                } else {
                    e.emit(body_start, close.body_end, .plain);
                }
            }
            if (close.close_end > close.close_start) {
                e.emit(close.close_start, close.close_end, .keyword);
                pos = close.close_end;
            } else {
                pos = n;
            }
            if (pos < n and src[pos] == '\n') pos += 1;
            continue;
        }

        const line_end = std.mem.indexOfScalarPos(u8, src, pos, '\n') orelse n;
        scanMarkdownLine(src, pos, line_end, e);
        if (line_end >= n) break;
        pos = line_end + 1;
    }
}

const md_grammar: Grammar = Grammar.init("md", &scanMarkdown, &.{"markdown"});

/// Returns the Markdown grammar (including fenced code block embedding).
pub fn md() *const Grammar {
    return &md_grammar;
}
