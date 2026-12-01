const std = @import("std");
const engine = @import("engine.zig");
const TokenKind = @import("token.zig").TokenKind;
const WordTable = @import("wordtable.zig").WordTable;

pub fn scanNestedComment(src: []const u8, start: usize, open: []const u8, close: []const u8) usize {
    var pos = start;
    var depth: usize = 1;
    while (pos < src.len and depth > 0) {
        const close_idx = std.mem.indexOf(u8, src[pos..], close) orelse return src.len;
        if (std.mem.indexOf(u8, src[pos .. pos + close_idx], open)) |open_idx| {
            depth += 1;
            pos += open_idx + open.len;
            continue;
        }
        depth -= 1;
        pos += close_idx + close.len;
    }
    return pos;
}

pub fn emitSpanWithTable(
    src: []const u8,
    start: usize,
    end: usize,
    base_kind: TokenKind,
    wt: *const WordTable,
    e: *engine.Emitter,
) void {
    if (start >= end) return;
    const min_b = wt.min_first;
    const max_b = wt.max_first;
    if (min_b > max_b) {
        e.emit(start, end, base_kind);
        return;
    }
    var cur = start;
    var i = start;
    while (i < end) {
        const ch = src[i];
        if (ch < min_b or ch > max_b or wt.len_mask[ch] == 0) {
            i += 1;
            continue;
        }
        if (i > start and isIdentCont(src[i - 1])) {
            i += 1;
            continue;
        }
        var j = i + 1;
        while (j < end and isIdentCont(src[j])) j += 1;
        const k = wt.lookup(src[i..j]);
        if (k != .plain) {
            if (i > cur) e.emit(cur, i, base_kind);
            e.emit(i, j, k);
            cur = j;
        }
        i = j;
    }
    if (cur < end) e.emit(cur, end, base_kind);
}

inline fn isIdentCont(c: u8) bool {
    return (c >= 'a' and c <= 'z') or (c >= 'A' and c <= 'Z') or (c >= '0' and c <= '9') or c == '_' or c >= 0x80;
}

pub const isDigit = std.ascii.isDigit;
const isHexDigit = std.ascii.isHex;

pub fn scanNumber(src: []const u8, pos: usize) usize {
    const n = src.len;
    var i = pos;
    if (i + 1 < n and src[i] == '0') {
        switch (src[i + 1]) {
            'x', 'X' => {
                i += 2;
                while (i < n and (isHexDigit(src[i]) or src[i] == '_')) i += 1;
                return i;
            },
            'b', 'B' => {
                i += 2;
                while (i < n and (src[i] == '0' or src[i] == '1' or src[i] == '_')) i += 1;
                return i;
            },
            'o', 'O' => {
                i += 2;
                while (i < n and ((src[i] >= '0' and src[i] <= '7') or src[i] == '_')) i += 1;
                return i;
            },
            else => {},
        }
    }

    if (i < n and src[i] == '.') {
        i += 1;
        while (i < n and (isDigit(src[i]) or src[i] == '_')) i += 1;
    } else {
        while (i < n and (isDigit(src[i]) or src[i] == '_')) i += 1;
        if (i + 1 < n and src[i] == '.' and isDigit(src[i + 1])) {
            i += 1;
            while (i < n and (isDigit(src[i]) or src[i] == '_')) i += 1;
        }
    }

    if (i < n and (src[i] == 'e' or src[i] == 'E')) {
        var j = i + 1;
        if (j < n and (src[j] == '+' or src[j] == '-')) j += 1;
        if (j < n and isDigit(src[j])) {
            i = j;
            while (i < n and (isDigit(src[i]) or src[i] == '_')) i += 1;
        }
    }

    return i;
}

pub fn scanEscape(src: []const u8, pos: usize) usize {
    const n = src.len;
    if (pos + 1 >= n) return n;
    const next = src[pos + 1];
    switch (next) {
        'x' => {
            var end = pos + 2;
            while (end < n and end < pos + 4 and isHexDigit(src[end])) end += 1;
            return end;
        },
        'u' => {
            var end = pos + 2;
            if (end < n and src[end] == '{') {
                end += 1;
                while (end < n and src[end] != '}' and src[end] != '\n') end += 1;
                if (end < n and src[end] == '}') end += 1;
                return end;
            }
            while (end < n and end < pos + 6 and isHexDigit(src[end])) end += 1;
            return end;
        },
        'U' => {
            var end = pos + 2;
            while (end < n and end < pos + 10 and isHexDigit(src[end])) end += 1;
            return end;
        },
        '0'...'7' => {
            var end = pos + 2;
            while (end < n and end < pos + 4 and src[end] >= '0' and src[end] <= '7') end += 1;
            return end;
        },
        else => {
            if (next >= 0x80) {
                const seq_len = std.unicode.utf8ByteSequenceLength(next) catch 1;
                return @min(n, pos + 1 + seq_len);
            }
            return pos + 2;
        },
    }
}

pub inline fn hasCallParen(src: []const u8, pos_in: usize) bool {
    var pos = pos_in;
    while (pos < src.len and (src[pos] == ' ' or src[pos] == '\t')) pos += 1;
    return pos < src.len and src[pos] == '(';
}
