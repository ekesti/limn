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

fn recordLenMask(len_mask: *[256]u32, min_first: *u8, max_first: *u8, fold_case: bool, first: u8, n: usize) void {
    const bit: u32 = if (n < 32) @as(u32, 1) << @intCast(n) else 1;
    len_mask[first] |= bit;
    min_first.* = @min(min_first.*, first);
    max_first.* = @max(max_first.*, first);
    if (fold_case and first >= 'a' and first <= 'z') {
        const up = std.ascii.toUpper(first);
        len_mask[up] |= bit;
        min_first.* = @min(min_first.*, up);
        max_first.* = @max(max_first.*, up);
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

/// Compact open-addressed comptime lookup table for keywords, types, and constants.
pub const WordTable = struct {
    blob: []const u8,
    slots: []const WordSlot,
    len_mask: [256]u32,
    max_len: usize,
    min_first: u8,
    max_first: u8,
    fold_case: bool,

    pub const empty: WordTable = .{
        .blob = "",
        .slots = &.{},
        .len_mask = @splat(0),
        .max_len = 0,
        .min_first = 255,
        .max_first = 0,
        .fold_case = false,
    };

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
        var min_first: u8 = 255;
        var max_first: u8 = 0;

        for (entries) |entry| {
            const bytes = entry.word;
            if (bytes.len == 0 or bytes.len > 255 or blob.len + bytes.len > 65535) continue;
            const off: u16 = @intCast(blob.len);
            blob = blob ++ bytes;
            max_len = @max(max_len, bytes.len);
            recordLenMask(&len_mask, &min_first, &max_first, fold_case, bytes[0], bytes.len);
            insertSlot(&slots_arr, bytes, off, entry.kind);
        }

        const frozen_slots = slots_arr;
        return .{
            .blob = blob,
            .slots = &frozen_slots,
            .len_mask = len_mask,
            .max_len = max_len,
            .min_first = min_first,
            .max_first = max_first,
            .fold_case = fold_case,
        };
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
