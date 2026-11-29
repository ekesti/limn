const std = @import("std");
const limn = @import("limn");

const CorpusFile = struct {
    filename: []const u8,
    limn_lang: []const u8,
};

fn measure(
    io: std.Io,
    bytes_per_iter: usize,
    ctx: anytype,
    comptime func: fn (@TypeOf(ctx)) void,
) f64 {
    for (0..8) |_| {
        func(ctx);
    }
    const target_ns: i96 = 500_000_000;
    var iters: usize = 1;
    while (true) {
        const t0 = std.Io.Timestamp.now(io, .awake);
        for (0..iters) |_| {
            func(ctx);
        }
        const ns = t0.durationTo(std.Io.Timestamp.now(io, .awake)).toNanoseconds();
        if (ns >= target_ns or iters >= (@as(usize, 1) << 24)) {
            const elapsed_s = @as(f64, @floatFromInt(ns)) / 1_000_000_000.0;
            const total_bytes = @as(f64, @floatFromInt(bytes_per_iter)) * @as(f64, @floatFromInt(iters));
            return total_bytes / (elapsed_s * 1_000_000.0);
        }
        if (ns < 10_000_000) {
            iters *= 16;
        } else {
            iters *= 2;
        }
    }
}

pub fn main(init: std.process.Init) !void {
    const io = init.io;
    const alloc = std.heap.smp_allocator;

    var stdout_buf: [2048]u8 = undefined;
    var stdout_fw: std.Io.File.Writer = .init(.stdout(), io, &stdout_buf);
    const out = &stdout_fw.interface;

    const reg = limn.lang.all();
    var corpus_dir = try std.Io.Dir.cwd().openDir(io, "bench/corpus", .{});
    defer corpus_dir.close(io);

    const files = [_]CorpusFile{
        .{ .filename = "sample.go", .limn_lang = "go" },
        .{ .filename = "sample.js", .limn_lang = "js" },
        .{ .filename = "sample.rs", .limn_lang = "rs" },
        .{ .filename = "sample.json", .limn_lang = "json" },
    };

    try out.print("{s: <14} {s: >6} | {s: >12} | {s: >12}\n", .{ "File", "Bytes", "limn tok", "limn html" });
    try out.print("-----------------------------------------------------\n", .{});

    var tok_buf: std.ArrayList(limn.Token) = try .initCapacity(alloc, 1024);
    defer tok_buf.deinit(alloc);

    for (files) |f| {
        const src = try corpus_dir.readFileAlloc(io, f.filename, alloc, .unlimited);
        defer alloc.free(src);
        const n = src.len;
        const g = reg.lookup(f.limn_lang);

        const TokCtx = struct {
            alloc: std.mem.Allocator,
            buf: *std.ArrayList(limn.Token),
            src: []const u8,
            g: ?*const limn.Grammar,
            reg: *const limn.Registry,
        };
        const limn_tok = measure(io, n, TokCtx{
            .alloc = alloc,
            .buf = &tok_buf,
            .src = src,
            .g = g,
            .reg = reg,
        }, struct {
            fn run(c: TokCtx) void {
                c.buf.clearRetainingCapacity();
                var s = c.src;
                std.mem.doNotOptimizeAway(&s);
                limn.tokenizeInto(c.alloc, c.buf, s, c.g, c.reg) catch unreachable;
                const count = c.buf.items.len;
                std.mem.doNotOptimizeAway(&count);
            }
        }.run);

        const HtmlCtx = struct {
            alloc: std.mem.Allocator,
            reg: *const limn.Registry,
            src: []const u8,
            lang: []const u8,
        };
        const limn_html = measure(io, n, HtmlCtx{
            .alloc = alloc,
            .reg = reg,
            .src = src,
            .lang = f.limn_lang,
        }, struct {
            fn run(c: HtmlCtx) void {
                var s = c.src;
                std.mem.doNotOptimizeAway(&s);
                const res = limn.render.html(c.alloc, c.reg, s, .{
                    .lang = c.lang,
                    .theme = &limn.theme.tokyo_night,
                    .hide_line_numbers = true,
                }) catch unreachable;
                std.mem.doNotOptimizeAway(&res);
                c.alloc.free(res);
            }
        }.run);

        try out.print("{s: <14} {d: >6} | {d: >9.2} MB | {d: >9.2} MB\n", .{ f.filename, n, limn_tok, limn_html });
    }

    try out.flush();
}
