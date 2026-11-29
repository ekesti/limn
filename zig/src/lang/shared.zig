const std = @import("std");
const cursor = @import("../cursor.zig");
const engine = @import("../engine.zig");

const Emitter = engine.Emitter;

pub const isAsciiAlpha = std.ascii.isAlphabetic;
pub const isAsciiAlnum = std.ascii.isAlphanumeric;

pub inline fn isHyphenIdentCont(c: u8) bool {
    return cursor.isIdentCont(c) or c == '-';
}

pub fn nextRuneEnd(src: []const u8, pos: usize) usize {
    if (pos >= src.len) return src.len;
    if (src[pos] < 0x80) return pos + 1;
    const len = std.unicode.utf8ByteSequenceLength(src[pos]) catch 1;
    return @min(src.len, pos + len);
}

pub fn looksLikeNumber(w: []const u8) bool {
    if (w.len == 0) return false;
    var i: usize = 0;
    if (w[0] == '-' or w[0] == '+') {
        i += 1;
        if (i >= w.len) return false;
    }
    if (!cursor.isDigit(w[i])) return false;
    while (i < w.len) : (i += 1) {
        const c = w[i];
        if (cursor.isDigit(c) or c == '.' or c == '_' or c == 'x' or c == 'X' or c == 'e' or c == 'E' or
            c == '+' or c == '-' or (c >= 'a' and c <= 'f') or (c >= 'A' and c <= 'F'))
        {
            continue;
        }
        return false;
    }
    return true;
}

pub fn emitCommentEol(src: []const u8, pos: usize, e: *Emitter) usize {
    const end = std.mem.indexOfScalarPos(u8, src, pos, '\n') orelse src.len;
    cursor.emitCommentWithTodo(src, pos, end, e);
    return end;
}

pub fn scanQuotedEscaped(src: []const u8, pos: usize, quote: u8, multiline: bool, e: *Emitter) usize {
    const n = src.len;
    var i = pos + 1;
    var seg = pos;
    while (i < n) {
        const ch = src[i];
        if (ch == quote) {
            i += 1;
            e.emit(seg, i, .string);
            return i;
        }
        if (!multiline and ch == '\n') {
            if (i > seg) e.emit(seg, i, .string);
            return i;
        }
        if (ch == '\\') {
            if (i > seg) e.emit(seg, i, .string);
            const esc_end = cursor.scanEscape(src, i);
            e.emit(i, esc_end, .escape);
            i = esc_end;
            seg = i;
            continue;
        }
        i += 1;
    }
    e.emit(seg, n, .string);
    return n;
}
