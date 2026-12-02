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

fn recordLenMask(len_mask: *[128]u32, has_non_ascii: *bool, fold_case: bool, first: u8, n: usize) void {
    if (first >= 128) {
        has_non_ascii.* = true;
        return;
    }
    const bit: u32 = if (n < 32) @as(u32, 1) << @intCast(n) else 1;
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

pub const CompiledWordTable = struct {
    table: WordTable,
    blob: []const u8,
    slots: []const WordSlot,
};

/// Pointer-free comptime lookup table descriptor referencing shared VM `wt_blob` and `wt_slots`.
pub const WordTable = struct {
    slots_off: u16 = 0,
    slots_mask: u16 = 0,
    max_len: u8 = 0,
    fold_case: bool = false,
    has_non_ascii: bool = false,
    len_mask: [128]u32 = @splat(0),

    pub const empty: WordTable = .{};

    /// Compiles groups at comptime into a pointer-free descriptor + blob/slots slices.
    pub fn buildComptime(
        comptime fold_case: bool,
        comptime groups: []const WordGroup,
        comptime base_blob_off: usize,
        comptime base_slots_off: usize,
    ) CompiledWordTable {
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

        if (entries.len == 0) {
            return .{ .table = empty, .blob = "", .slots = &.{} };
        }

        const size = tableSizeFor(entries.len);
        var slots_arr: [size]WordSlot = @splat(WordSlot{});
        var blob: []const u8 = "";
        var len_mask: [128]u32 = @splat(0);
        var has_non_ascii = false;
        var max_len: usize = 0;

        for (entries) |entry| {
            const bytes = entry.word;
            if (bytes.len == 0 or bytes.len > 255 or base_blob_off + blob.len + bytes.len > 65535) continue;
            const off: u16 = @intCast(base_blob_off + blob.len);
            blob = blob ++ bytes;
            max_len = @max(max_len, bytes.len);
            recordLenMask(&len_mask, &has_non_ascii, fold_case, bytes[0], bytes.len);
            insertSlot(&slots_arr, bytes, off, entry.kind);
        }

        const frozen_slots = slots_arr;
        return .{
            .table = .{
                .slots_off = @intCast(base_slots_off),
                .slots_mask = @intCast(size - 1),
                .max_len = @intCast(max_len),
                .fold_case = fold_case,
                .has_non_ascii = has_non_ascii,
                .len_mask = len_mask,
            },
            .blob = blob,
            .slots = &frozen_slots,
        };
    }

    pub inline fn lookup(
        self: *const WordTable,
        blob: []const u8,
        slots: []const WordSlot,
        word: []const u8,
    ) TokenKind {
        const n = word.len;
        if (n == 0 or n > self.max_len) return .plain;
        const c0 = word[0];
        if (c0 < 128) {
            if (n < 32 and (self.len_mask[c0] & (@as(u32, 1) << @intCast(n))) == 0) {
                return .plain;
            }
        } else if (!self.has_non_ascii) {
            return .plain;
        }
        return self.lookupSlow(blob, slots, word);
    }

    fn lookupSlow(
        self: *const WordTable,
        blob: []const u8,
        slots: []const WordSlot,
        word: []const u8,
    ) TokenKind {
        const n = word.len;
        const base: usize = self.slots_off;
        const mask: usize = self.slots_mask;
        const tag = wordTag(word, self.fold_case);
        var idx = @as(usize, mixWordTag(tag)) & mask;
        while (true) {
            const s = slots[base + idx];
            if (s.tag == 0) return .plain;
            if (s.tag == tag) {
                if (n <= 3) return s.kind;
                const cand = blob[@as(usize, s.off)..][0..n];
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
