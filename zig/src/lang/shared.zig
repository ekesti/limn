const std = @import("std");
const cursor = @import("../cursor.zig");
const engine = @import("../engine.zig");

const token = @import("../token.zig");

const Emitter = engine.Emitter;
const TokenKind = token.TokenKind;

pub fn scanStringDelim(
    src: []const u8,
    start: usize,
    body_pos: usize,
    close_delim: []const u8,
    multiline: bool,
    raw: bool,
    escapes: bool,
    e: *Emitter,
) usize {
    return scanStringKind(src, start, body_pos, close_delim, multiline, raw, escapes, false, .string, e);
}

pub fn scanStringKind(
    src: []const u8,
    start: usize,
    body_pos: usize,
    close_delim: []const u8,
    multiline: bool,
    raw: bool,
    escapes: bool,
    doubled_quote: bool,
    kind: TokenKind,
    e: *Emitter,
) usize {
    const n = src.len;
    if (raw and !doubled_quote) {
        if (close_delim.len == 1) {
            const q = close_delim[0];
            if (std.mem.indexOfScalarPos(u8, src, body_pos, q)) |idx| {
                var end = idx + 1;
                if (!multiline) {
                    if (std.mem.indexOfScalar(u8, src[body_pos..idx], '\n')) |nl| {
                        end = body_pos + nl;
                    }
                }
                e.emit(start, end, kind);
                return end;
            }
        } else if (std.mem.indexOfPos(u8, src, body_pos, close_delim)) |idx| {
            const end = idx + close_delim.len;
            e.emit(start, end, kind);
            return end;
        }
        var end = n;
        if (!multiline) {
            if (std.mem.indexOfScalarPos(u8, src, body_pos, '\n')) |nl| {
                end = nl;
            }
        }
        e.emit(start, end, kind);
        return end;
    }

    var i = body_pos;
    var seg_start = start;
    while (i < n) {
        const ch = src[i];
        if (ch == '\n' and !multiline) {
            e.emit(seg_start, i, kind);
            return i;
        }
        if (close_delim.len == 1) {
            if (ch == close_delim[0]) {
                if (doubled_quote and i + 1 < n and src[i + 1] == ch) {
                    i += 2;
                    continue;
                }
                i += 1;
                e.emit(seg_start, i, kind);
                return i;
            }
        } else if (n - i >= close_delim.len and std.mem.eql(u8, src[i .. i + close_delim.len], close_delim)) {
            i += close_delim.len;
            e.emit(seg_start, i, kind);
            return i;
        }
        if (!raw and ch == '\\') {
            const esc_end = cursor.scanEscape(src, i);
            if (escapes) {
                if (i > seg_start) e.emit(seg_start, i, kind);
                e.emit(i, esc_end, .escape);
                seg_start = esc_end;
            }
            i = esc_end;
            continue;
        }
        i += 1;
    }
    e.emit(seg_start, n, kind);
    return n;
}

pub inline fn isHexOrNumByte(c: u8) bool {
    return std.ascii.isHex(c) or c == '.' or c == 'x' or c == 'X' or c == '+' or c == '-' or c == '_';
}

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
