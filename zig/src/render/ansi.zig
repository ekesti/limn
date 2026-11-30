const std = @import("std");
const engine = @import("../engine.zig");
const theme = @import("../theme.zig");
const token = @import("../token.zig");

pub const AnsiOptions = struct {
    theme: ?*const theme.Theme = null,
    italic_comments: bool = false,
};

const AnsiTable = struct {
    const Span = struct { start: u16 = 0, len: u8 = 0 };

    buf: [token.kind_count * 28]u8 = undefined,
    spans: [token.kind_count]Span = @splat(Span{}),

    fn build(opts: AnsiOptions) AnsiTable {
        var tbl: AnsiTable = .{};
        var pos: usize = 0;
        for (token.semantic_kinds) |kind| {
            const italic = opts.italic_comments and kind == .comment;
            const rgb = if (opts.theme) |th| blk: {
                const col = th.tokens[kind.index()];
                break :blk col.rgb orelse theme.parseHexRgb(col.hex);
            } else null;
            if (rgb) |c| {
                const s = if (italic)
                    std.fmt.bufPrint(tbl.buf[pos..], "\x1b[3;38;2;{d};{d};{d}m", .{ c.r, c.g, c.b }) catch unreachable
                else
                    std.fmt.bufPrint(tbl.buf[pos..], "\x1b[38;2;{d};{d};{d}m", .{ c.r, c.g, c.b }) catch unreachable;
                tbl.spans[kind.index()] = .{ .start = @intCast(pos), .len = @intCast(s.len) };
                pos += s.len;
            } else if (italic) {
                const s = std.fmt.bufPrint(tbl.buf[pos..], "\x1b[3m", .{}) catch unreachable;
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

/// Reusable 24-bit ANSI truecolor renderer with precomputed escape sequences.
pub const AnsiRenderer = struct {
    tbl: AnsiTable,

    pub fn init(opts: AnsiOptions) AnsiRenderer {
        return .{ .tbl = AnsiTable.build(opts) };
    }

    /// Tokenizes src using reg and appends 24-bit ANSI truecolor output to out.
    pub fn appendHighlight(
        self: *const AnsiRenderer,
        allocator: std.mem.Allocator,
        out: *std.ArrayList(u8),
        reg: *const engine.Registry,
        src: []const u8,
        lang: []const u8,
    ) !void {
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
            .tbl = &self.tbl,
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

    /// Tokenizes src using reg and returns newly allocated 24-bit ANSI output.
    pub fn highlight(
        self: *const AnsiRenderer,
        allocator: std.mem.Allocator,
        reg: *const engine.Registry,
        src: []const u8,
        lang: []const u8,
    ) ![]u8 {
        var out: std.ArrayList(u8) = .empty;
        errdefer out.deinit(allocator);
        try self.appendHighlight(allocator, &out, reg, src, lang);
        return out.toOwnedSlice(allocator);
    }

    /// Appends 24-bit ANSI truecolor output for pre-computed tokens of src to out.
    pub fn append(
        self: *const AnsiRenderer,
        allocator: std.mem.Allocator,
        out: *std.ArrayList(u8),
        src: []const u8,
        tokens: []const token.Token,
    ) !void {
        try out.ensureTotalCapacity(allocator, out.items.len + src.len + tokens.len * 20);
        for (tokens) |t| {
            try emitAnsiToken(allocator, out, src, t, &self.tbl);
        }
    }

    /// Renders pre-computed tokens for src and returns newly allocated 24-bit ANSI output.
    pub fn render(
        self: *const AnsiRenderer,
        allocator: std.mem.Allocator,
        src: []const u8,
        tokens: []const token.Token,
    ) ![]u8 {
        var out: std.ArrayList(u8) = .empty;
        errdefer out.deinit(allocator);
        try self.append(allocator, &out, src, tokens);
        return out.toOwnedSlice(allocator);
    }
};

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
