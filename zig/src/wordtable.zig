const std = @import("std");
const TokenKind = @import("token.zig").TokenKind;

pub const WordGroup = struct {
    kind: TokenKind,
    words: []const u8,
};

pub const WordSlot = struct {
    tag: u32 = 0,
    off: u16 = 0,
    kind: TokenKind = .plain,
};

inline fn wordTag(bytes: []const u8, fold: bool) u32 {
    const n = bytes.len;
    var c0 = bytes[0];
    var cm = bytes[n >> 1];
    var cl = bytes[n - 1];
    if (fold) {
        c0 = std.ascii.toLower(c0);
        cm = std.ascii.toLower(cm);
        cl = std.ascii.toLower(cl);
    }
    return @as(u32, c0) | (@as(u32, cm) << 8) | (@as(u32, cl) << 16) | (@as(u32, @intCast(n)) << 24);
}

inline fn mixWordTag(tag: u32) u32 {
    var h = tag;
    h ^= h >> 16;
    h *%= 0x7feb_352d;
    h ^= h >> 15;
    return h;
}

fn tableSizeFor(count: usize) usize {
    var size: usize = 16;
    while (size < count * 5 / 2) size <<= 1;
    return size;
}

fn recordLenMask(len_mask: *[256]u32, fold_case: bool, first: u8, n: usize) void {
    if (n >= 32) return;
    const bit = @as(u32, 1) << @intCast(n);
    len_mask[first] |= bit;
    if (fold_case and first >= 'a' and first <= 'z') {
        len_mask[std.ascii.toUpper(first)] |= bit;
    }
}

fn insertSlot(slots: []WordSlot, bytes: []const u8, off: u16, kind: TokenKind) void {
    const mask = slots.len - 1;
    const tag = wordTag(bytes, false);
    var idx = @as(usize, mixWordTag(tag)) & mask;
    while (slots[idx].tag != 0) idx = (idx + 1) & mask;
    slots[idx] = .{
        .tag = tag,
        .off = off,
        .kind = kind,
    };
}

/// Compact open-addressed lookup table for keywords, types, and constants.
/// Supports both zero-cost comptime static construction and runtime construction.
pub const WordTable = struct {
    blob: []const u8,
    slots: []const WordSlot,
    len_mask: [256]u32,
    max_len: usize,
    fold_case: bool,
    allocator: ?std.mem.Allocator = null,

    pub const empty: WordTable = .{
        .blob = "",
        .slots = &.{},
        .len_mask = @splat(0),
        .max_len = 0,
        .fold_case = false,
        .allocator = null,
    };

    pub fn deinit(self: WordTable) void {
        if (self.allocator) |alloc| {
            if (self.blob.len > 0) alloc.free(self.blob);
            if (self.slots.len > 0) alloc.free(self.slots);
        }
    }

    /// Compiles groups at comptime into static .rodata with zero runtime init.
    pub fn initComptime(comptime fold_case: bool, comptime groups: []const WordGroup) WordTable {
        @setEvalBranchQuota(500_000);

        const Entry = struct { word: []const u8, kind: TokenKind };
        var entries: []const Entry = &.{};

        for (groups) |g| {
            if (g.kind == .plain or g.words.len == 0) continue;
            var it = std.mem.tokenizeAny(u8, g.words, " \t\r\n");
            while (it.next()) |raw| {
                const word: []const u8 = if (fold_case) blk: {
                    var lowered: [raw.len]u8 = undefined;
                    _ = std.ascii.lowerString(&lowered, raw);
                    const frozen = lowered;
                    break :blk &frozen;
                } else raw;

                var found_idx: ?usize = null;
                for (entries, 0..) |e, idx| {
                    if (std.mem.eql(u8, e.word, word)) {
                        found_idx = idx;
                        break;
                    }
                }
                if (found_idx) |fi| {
                    var next: [entries.len]Entry = undefined;
                    for (entries, 0..) |e, idx| {
                        next[idx] = if (idx == fi) .{ .word = e.word, .kind = g.kind } else e;
                    }
                    const frozen = next;
                    entries = &frozen;
                } else {
                    entries = entries ++ &[_]Entry{.{ .word = word, .kind = g.kind }};
                }
            }
        }

        if (entries.len == 0) return empty;

        const size = tableSizeFor(entries.len);
        var slots_arr: [size]WordSlot = @splat(WordSlot{});
        var blob: []const u8 = "";
        var len_mask: [256]u32 = @splat(0);
        var max_len: usize = 0;

        for (entries) |entry| {
            const bytes = entry.word;
            if (bytes.len == 0 or bytes.len > 255 or blob.len + bytes.len > 65535) continue;
            const off: u16 = @intCast(blob.len);
            blob = blob ++ bytes;
            max_len = @max(max_len, bytes.len);
            recordLenMask(&len_mask, fold_case, bytes[0], bytes.len);
            insertSlot(&slots_arr, bytes, off, entry.kind);
        }

        const frozen_slots = slots_arr;
        return .{
            .blob = blob,
            .slots = &frozen_slots,
            .len_mask = len_mask,
            .max_len = max_len,
            .fold_case = fold_case,
            .allocator = null,
        };
    }

    /// Compiles groups at runtime using allocator.
    pub fn init(allocator: std.mem.Allocator, fold_case: bool, groups: []const WordGroup) !WordTable {
        const Entry = struct { word: []const u8, kind: TokenKind };
        var entries: std.ArrayList(Entry) = .empty;
        defer entries.deinit(allocator);
        var temp_strings: std.ArrayList([]u8) = .empty;
        defer {
            for (temp_strings.items) |s| allocator.free(s);
            temp_strings.deinit(allocator);
        }

        for (groups) |g| {
            if (g.kind == .plain or g.words.len == 0) continue;
            var it = std.mem.tokenizeAny(u8, g.words, " \t\r\n");
            while (it.next()) |raw| {
                const word: []const u8 = if (fold_case) blk: {
                    const lower = try std.ascii.allocLowerString(allocator, raw);
                    try temp_strings.append(allocator, lower);
                    break :blk lower;
                } else raw;

                var updated = false;
                for (entries.items) |*e| {
                    if (std.mem.eql(u8, e.word, word)) {
                        e.kind = g.kind;
                        updated = true;
                        break;
                    }
                }
                if (!updated) {
                    try entries.append(allocator, .{ .word = word, .kind = g.kind });
                }
            }
        }

        if (entries.items.len == 0) return empty;

        const size = tableSizeFor(entries.items.len);
        const slots = try allocator.alloc(WordSlot, size);
        errdefer allocator.free(slots);
        @memset(slots, WordSlot{});

        var sb: std.ArrayList(u8) = .empty;
        errdefer sb.deinit(allocator);

        var len_mask: [256]u32 = @splat(0);
        var max_len: usize = 0;

        for (entries.items) |entry| {
            const bytes = entry.word;
            if (bytes.len == 0 or bytes.len > 255 or sb.items.len + bytes.len > 65535) continue;
            const off: u16 = @intCast(sb.items.len);
            try sb.appendSlice(allocator, bytes);
            max_len = @max(max_len, bytes.len);
            recordLenMask(&len_mask, fold_case, bytes[0], bytes.len);
            insertSlot(slots, bytes, off, entry.kind);
        }

        const blob = try sb.toOwnedSlice(allocator);
        return .{
            .blob = blob,
            .slots = slots,
            .len_mask = len_mask,
            .max_len = max_len,
            .fold_case = fold_case,
            .allocator = allocator,
        };
    }

    pub fn isEmpty(self: *const WordTable) bool {
        return self.slots.len == 0;
    }

    pub inline fn lookup(self: *const WordTable, word: []const u8) TokenKind {
        const n = word.len;
        if (n == 0 or n > self.max_len or
            (n < 32 and (self.len_mask[word[0]] & (@as(u32, 1) << @intCast(n))) == 0))
        {
            return .plain;
        }
        return self.lookupSlow(word);
    }

    fn lookupSlow(self: *const WordTable, word: []const u8) TokenKind {
        const n = word.len;
        const mask = self.slots.len - 1;
        const tag = wordTag(word, self.fold_case);
        var idx = @as(usize, mixWordTag(tag)) & mask;
        while (true) {
            const s = self.slots[idx];
            if (s.tag == 0) return .plain;
            if (s.tag == tag) {
                if (n <= 3) return s.kind;
                const cand = self.blob[@as(usize, s.off)..][0..n];
                const matched = if (self.fold_case)
                    std.ascii.eqlIgnoreCase(cand, word)
                else
                    std.mem.eql(u8, cand, word);
                if (matched) return s.kind;
            }
            idx = (idx + 1) & mask;
        }
    }
};
