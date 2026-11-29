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

inline fn isRadixDigit(c: u8, comptime hex: bool) bool {
    return if (hex) std.ascii.isHex(c) else cursor.isDigit(c);
}

fn scanDigitRun(w: []const u8, start: usize, comptime hex: bool) ?usize {
    var i = start;
    if (i >= w.len or !isRadixDigit(w[i], hex)) return null;
    i += 1;
    while (i < w.len) {
        const c = w[i];
        if (isRadixDigit(c, hex)) {
            i += 1;
        } else if (c == '_') {
            if (i + 1 >= w.len or !isRadixDigit(w[i + 1], hex)) return null;
            i += 1;
        } else {
            break;
        }
    }
    return i;
}

pub fn looksLikeNumber(w: []const u8) bool {
    if (w.len == 0) return false;
    var i: usize = 0;
    if (w[0] == '-' or w[0] == '+') {
        i += 1;
        if (i >= w.len) return false;
    }
    if (i + 1 < w.len and w[i] == '0' and (w[i + 1] == 'x' or w[i + 1] == 'X')) {
        const end = scanDigitRun(w, i + 2, true) orelse return false;
        return end == w.len;
    }
    i = scanDigitRun(w, i, false) orelse return false;
    if (i < w.len and w[i] == '.') {
        i = scanDigitRun(w, i + 1, false) orelse return false;
    }
    if (i < w.len and (w[i] == 'e' or w[i] == 'E')) {
        i += 1;
        if (i < w.len and (w[i] == '+' or w[i] == '-')) {
            i += 1;
        }
        i = scanDigitRun(w, i, false) orelse return false;
    }
    return i == w.len;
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
