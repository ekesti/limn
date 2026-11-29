const std = @import("std");
const engine = @import("../engine.zig");
const theme = @import("../theme.zig");
const token = @import("../token.zig");

const AnsiTable = struct {
    const Span = struct { start: u16 = 0, len: u8 = 0 };

    buf: [token.kind_count * 24]u8 = undefined,
    spans: [token.kind_count]Span = @splat(Span{}),

    fn build(th: *const theme.Theme) AnsiTable {
        var tbl: AnsiTable = .{};
        var pos: usize = 0;
        for (token.semantic_kinds) |kind| {
            const col = th.tokens[kind.index()];
            const rgb = col.rgb orelse theme.parseHexRgb(col.hex);
            if (rgb) |c| {
                const s = std.fmt.bufPrint(tbl.buf[pos..], "\x1b[38;2;{d};{d};{d}m", .{ c.r, c.g, c.b }) catch unreachable;
                tbl.spans[kind.index()] = .{ .start = @intCast(pos), .len = @intCast(s.len) };
                pos += s.len;
            }
        }
        return tbl;
    }

    inline fn get(self: *const AnsiTable, kind: token.TokenKind) []const u8 {
        const sp = self.spans[kind.index()];
        return self.buf[sp.start .. sp.start + sp.len];
    }
};

/// Appends 24-bit ANSI truecolor output for src tokenized with reg to out.
pub fn appendAnsi(
    allocator: std.mem.Allocator,
    out: *std.ArrayList(u8),
    reg: *const engine.Registry,
    src: []const u8,
    lang: []const u8,
    th: *const theme.Theme,
) !void {
    const tbl = AnsiTable.build(th);
    try out.ensureTotalCapacity(allocator, out.items.len + src.len * 4 + 64);

    const Ctx = struct {
        alloc: std.mem.Allocator,
        out: *std.ArrayList(u8),
        src: []const u8,
        tbl: *const AnsiTable,
        oom: bool = false,
    };
    var ctx: Ctx = .{
        .alloc = allocator,
        .out = out,
        .src = src,
        .tbl = &tbl,
    };
    const EmitterCb = struct {
        fn onToken(c: *Ctx, t: token.Token) bool {
            emitAnsiToken(c.alloc, c.out, c.src, t, c.tbl) catch {
                c.oom = true;
                return false;
            };
            return true;
        }
    };
    engine.eachTokenWhile(src, reg.lookup(lang), reg, &ctx, EmitterCb.onToken);
    if (ctx.oom) return error.OutOfMemory;
}

/// Tokenizes src using reg and returns newly allocated 24-bit ANSI truecolor output.
pub fn ansi(allocator: std.mem.Allocator, reg: *const engine.Registry, src: []const u8, lang: []const u8, th: *const theme.Theme) ![]u8 {
    var out: std.ArrayList(u8) = .empty;
    errdefer out.deinit(allocator);
    try appendAnsi(allocator, &out, reg, src, lang, th);
    return out.toOwnedSlice(allocator);
}

/// Renders pre-computed tokens for src with 24-bit ANSI truecolor escape sequences.
pub fn ansiTokens(allocator: std.mem.Allocator, src: []const u8, tokens: []const token.Token, th: *const theme.Theme) ![]u8 {
    const tbl = AnsiTable.build(th);
    var out: std.ArrayList(u8) = try .initCapacity(allocator, src.len + tokens.len * 20);
    errdefer out.deinit(allocator);
    for (tokens) |t| {
        try emitAnsiToken(allocator, &out, src, t, &tbl);
    }
    return out.toOwnedSlice(allocator);
}

fn emitAnsiToken(
    allocator: std.mem.Allocator,
    out: *std.ArrayList(u8),
    src: []const u8,
    t: token.Token,
    tbl: *const AnsiTable,
) !void {
    const text = t.text(src);
    const seq = tbl.get(t.kind);
    if (seq.len == 0) {
        try out.appendSlice(allocator, text);
    } else {
        try out.appendSlice(allocator, seq);
        try out.appendSlice(allocator, text);
        try out.appendSlice(allocator, "\x1b[0m");
    }
}
