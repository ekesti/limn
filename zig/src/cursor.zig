const std = @import("std");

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
        if (i + 1 < n and src[i] == '.') {
            if (isDigit(src[i + 1])) {
                i += 1;
                while (i < n and (isDigit(src[i]) or src[i] == '_')) i += 1;
            } else if (src[i + 1] == 'e' or src[i + 1] == 'E') {
                var j = i + 2;
                if (j < n and (src[j] == '+' or src[j] == '-')) j += 1;
                if (j < n and isDigit(src[j])) i += 1;
            }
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

pub const esc_hex2: u8 = 1 << 0;
pub const esc_u4: u8 = 1 << 1;
pub const esc_u8: u8 = 1 << 2;
pub const esc_u_brace: u8 = 1 << 3;
pub const esc_oct3: u8 = 1 << 4;

pub fn scanEscape(src: []const u8, pos: usize, flags: u8) usize {
    const n = src.len;
    if (pos + 1 >= n) return n;
    const next = src[pos + 1];
    if (flags != 0) {
        switch (next) {
            'x' => if ((flags & esc_hex2) != 0) {
                var end = pos + 2;
                while (end < n and end < pos + 4 and isHexDigit(src[end])) end += 1;
                return end;
            },
            'u' => {
                const end0 = pos + 2;
                if ((flags & esc_u_brace) != 0 and end0 < n and src[end0] == '{') {
                    var j = end0 + 1;
                    var has_hex = false;
                    while (j < n) {
                        const c = src[j];
                        if (isHexDigit(c)) {
                            has_hex = true;
                            j += 1;
                        } else if (c == '_' or c == ' ') {
                            j += 1;
                        } else {
                            break;
                        }
                    }
                    if (has_hex and j < n and src[j] == '}') return j + 1;
                    return end0;
                }
                if ((flags & esc_u4) != 0) {
                    var end = end0;
                    while (end < n and end < pos + 6 and isHexDigit(src[end])) end += 1;
                    return end;
                }
            },
            'U' => if ((flags & esc_u8) != 0) {
                var end = pos + 2;
                while (end < n and end < pos + 10 and isHexDigit(src[end])) end += 1;
                return end;
            },
            '0'...'7' => if ((flags & esc_oct3) != 0) {
                var end = pos + 2;
                while (end < n and end < pos + 4 and src[end] >= '0' and src[end] <= '7') end += 1;
                return end;
            },
            else => {},
        }
    }
    if (next == '\r' and pos + 2 < n and src[pos + 2] == '\n') return pos + 3;
    if (next >= 0x80) {
        const seq_len = std.unicode.utf8ByteSequenceLength(next) catch 1;
        return @min(n, pos + 1 + seq_len);
    }
    return pos + 2;
}

pub inline fn findByte2(s: []const u8, a: u8, b: u8) ?usize {
    const vec_len = 16;
    const Vec = @Vector(vec_len, u8);
    const va: Vec = @splat(a);
    const vb: Vec = @splat(b);
    var i: usize = 0;
    while (i + vec_len <= s.len) : (i += vec_len) {
        const chunk: Vec = s[i..][0..vec_len].*;
        const m: u16 = @as(u16, @bitCast(chunk == va)) | @as(u16, @bitCast(chunk == vb));
        if (m != 0) return i + @ctz(m);
    }
    while (i < s.len) : (i += 1) {
        const ch = s[i];
        if (ch == a or ch == b) return i;
    }
    return null;
}

pub inline fn findByte3(s: []const u8, a: u8, b: u8, c: u8) ?usize {
    const vec_len = 16;
    const Vec = @Vector(vec_len, u8);
    const va: Vec = @splat(a);
    const vb: Vec = @splat(b);
    const vc: Vec = @splat(c);
    var i: usize = 0;
    while (i + vec_len <= s.len) : (i += vec_len) {
        const chunk: Vec = s[i..][0..vec_len].*;
        const m: u16 = @as(u16, @bitCast(chunk == va)) |
            @as(u16, @bitCast(chunk == vb)) |
            @as(u16, @bitCast(chunk == vc));
        if (m != 0) return i + @ctz(m);
    }
    while (i < s.len) : (i += 1) {
        const ch = s[i];
        if (ch == a or ch == b or ch == c) return i;
    }
    return null;
}
