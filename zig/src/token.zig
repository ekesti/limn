const std = @import("std");

/// Semantic category of a highlighted token.
/// Numeric discriminants match the C ABI (`enum limn_token_kind`).
pub const TokenKind = enum(u8) {
    plain = 0,
    keyword = 1,
    type = 2,
    constant = 3,
    number = 4,
    string = 5,
    escape = 6,
    comment = 7,
    func = 8,
    variable = 9,
    property = 10,
    operator = 11,
    punctuation = 12,
    section = 13,
    inserted = 14,
    deleted = 15,
    err = 16,

    /// Returns the short lowercase name of this token kind (e.g. "kwd", "str").
    pub fn asStr(self: TokenKind) [:0]const u8 {
        return kind_names[@backingInt(self)];
    }

    pub fn index(self: TokenKind) usize {
        return @backingInt(self);
    }
};

pub const kind_count: usize = 17;

pub const kind_names: [kind_count][:0]const u8 = .{
    "plain",
    "kwd",
    "type",
    "const",
    "num",
    "str",
    "esc",
    "cmnt",
    "func",
    "var",
    "prop",
    "oper",
    "punct",
    "section",
    "ins",
    "del",
    "err",
};

pub const semantic_kinds: [kind_count - 1]TokenKind = .{
    .keyword,
    .type,
    .constant,
    .number,
    .string,
    .escape,
    .comment,
    .func,
    .variable,
    .property,
    .operator,
    .punctuation,
    .section,
    .inserted,
    .deleted,
    .err,
};

/// Contiguous UTF-8 byte span [start, end) paired with a TokenKind.
/// Layout is C ABI compatible (12 bytes).
pub const Token = extern struct {
    start: u32,
    end: u32,
    kind: TokenKind,

    pub fn init(start: u32, end: u32, kind: TokenKind) Token {
        return .{ .start = start, .end = end, .kind = kind };
    }

    pub fn text(self: Token, src: []const u8) []const u8 {
        return src[self.start..self.end];
    }

    pub fn len(self: Token) usize {
        return @as(usize, self.end - self.start);
    }

    pub fn isEmpty(self: Token) bool {
        return self.start >= self.end;
    }
};

comptime {
    std.debug.assert(@sizeOf(Token) == 12);
    std.debug.assert(@alignOf(Token) == 4);
}

/// Result of splitLines; owns line slices and flat token storage.
pub const SplitLines = struct {
    lines: []const []const Token,
    storage: []const Token,
    allocator: std.mem.Allocator,

    pub fn deinit(self: SplitLines) void {
        if (self.lines.len > 0) self.allocator.free(self.lines);
        if (self.storage.len > 0) self.allocator.free(self.storage);
    }
};

/// Groups tokens by '\n' boundaries, splitting multi-line tokens and omitting '\n'
/// while preserving exact UTF-8 byte offsets into src.
pub fn splitLines(allocator: std.mem.Allocator, src: []const u8, tokens: []const Token) !SplitLines {
    if (src.len == 0) {
        return .{ .lines = &.{}, .storage = &.{}, .allocator = allocator };
    }

    var flat: std.ArrayList(Token) = .empty;
    errdefer flat.deinit(allocator);
    var counts: std.ArrayList(usize) = .empty;
    defer counts.deinit(allocator);

    var cur_count: usize = 0;
    for (tokens) |tok| {
        var cur: usize = @min(@as(usize, tok.start), src.len);
        const end: usize = @min(@as(usize, tok.end), src.len);
        while (cur < end) {
            if (std.mem.indexOfScalarPos(u8, src[0..end], cur, '\n')) |nl| {
                if (nl > cur) {
                    try flat.append(allocator, Token.init(@intCast(cur), @intCast(nl), tok.kind));
                    cur_count += 1;
                }
                try counts.append(allocator, cur_count);
                cur_count = 0;
                cur = nl + 1;
            } else {
                try flat.append(allocator, Token.init(@intCast(cur), @intCast(end), tok.kind));
                cur_count += 1;
                break;
            }
        }
    }
    try counts.append(allocator, cur_count);

    const storage = try flat.toOwnedSlice(allocator);
    errdefer allocator.free(storage);
    const lines = try allocator.alloc([]const Token, counts.items.len);
    var offset: usize = 0;
    for (counts.items, 0..) |cnt, i| {
        lines[i] = storage[offset .. offset + cnt];
        offset += cnt;
    }

    return .{ .lines = lines, .storage = storage, .allocator = allocator };
}
