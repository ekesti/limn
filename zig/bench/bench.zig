const std = @import("std");
const limn = @import("limn");

fn repeatStr(alloc: std.mem.Allocator, s: []const u8, n: usize) ![]u8 {
    const out = try alloc.alloc(u8, s.len * n);
    for (0..n) |i| {
        @memcpy(out[i * s.len .. (i + 1) * s.len], s);
    }
    return out;
}

fn measure(
    w: *std.Io.Writer,
    io: std.Io,
    name: []const u8,
    bytes_per_iter: usize,
    iters: usize,
    ctx: anytype,
    comptime func: fn (@TypeOf(ctx)) void,
) !void {
    for (0..8) |_| {
        func(ctx);
    }
    const t0 = std.Io.Timestamp.now(io, .awake);
    for (0..iters) |_| {
        func(ctx);
    }
    const ns = t0.durationTo(std.Io.Timestamp.now(io, .awake)).toNanoseconds();
    const elapsed_s = @as(f64, @floatFromInt(ns)) / 1_000_000_000.0;
    const total_bytes = @as(f64, @floatFromInt(bytes_per_iter)) * @as(f64, @floatFromInt(iters));
    const mb_per_s = total_bytes / (elapsed_s * 1_000_000.0);
    try w.print("{s: <24} {d: >8.2} MB/s\n", .{ name, mb_per_s });
}

const Sample = struct {
    name: []const u8,
    unit: []const u8,
};

pub fn main(init: std.process.Init) !void {
    const io = init.io;
    const alloc = std.heap.smp_allocator;

    var stdout_buf: [2048]u8 = undefined;
    var stdout_fw: std.Io.File.Writer = .init(.stdout(), io, &stdout_buf);
    const out = &stdout_fw.interface;

    const reg = limn.lang.all();

    const samples = [_]Sample{
        .{ .name = "go", .unit = "package main\n// TODO: check\nfunc add(a, b int) int { s := `raw\\n`; return a + b + len(s) }\n" },
        .{ .name = "ts", .unit = "interface User { readonly id: string }\nconst u: User = { id: `u-${1}` };\n" },
        .{ .name = "py", .unit = "@dec\ndef greet(name: str) -> str:\n    return f\"hi {name.upper()} {{ok}}\"\n" },
        .{ .name = "rs", .unit = "#[derive(Debug)]\nfn f<'a>(s: &'a str) -> usize { /* /* nest */ */ let r = r#\"raw\"#; println!(\"{}\", r); 0..10; 1 }\n" },
        .{ .name = "sql", .unit = "-- query\nSELECT id, name FROM users WHERE active = TRUE AND age >= 18;\n" },
        .{ .name = "json", .unit = "{\n  // jsonc\n  \"name\": \"limn\\n\",\n  \"count\": 42,\n  \"ok\": true\n}\n" },
        .{ .name = "html", .unit = "<!DOCTYPE html>\n<html><!-- TODO --><style>.a{color:#fff}</style><script>const x = 1</script></html>\n" },
        .{ .name = "md", .unit = "# Title\n> quote\n**bold** *em* `code` [link](https://example.com)\n```go\npackage main\n```\n" },
    };

    const detect_src = try repeatStr(alloc, "package main\nimport \"fmt\"\nfunc main() { fmt.Println(\"hello\") }\n", 200);
    defer alloc.free(detect_src);

    const DetectCtx = struct { src: []const u8 };
    try measure(out, io, "detect", detect_src.len, 20_000, DetectCtx{ .src = detect_src }, struct {
        fn run(c: DetectCtx) void {
            var s = c.src;
            std.mem.doNotOptimizeAway(&s);
            const r = limn.detect(s);
            std.mem.doNotOptimizeAway(&r);
        }
    }.run);

    var tok_buf: std.ArrayList(limn.Token) = try .initCapacity(alloc, 4096);
    defer tok_buf.deinit(alloc);

    var go_src: []const u8 = "";
    defer if (go_src.len > 0) alloc.free(go_src);

    for (samples) |sample| {
        const src = try repeatStr(alloc, sample.unit, 40);
        const keep_go = std.mem.eql(u8, sample.name, "go");
        if (keep_go) go_src = src;
        defer if (!keep_go) alloc.free(src);

        const g = reg.lookup(sample.name);
        var label_buf: [64]u8 = undefined;
        const label = try std.fmt.bufPrint(&label_buf, "tokenize_into/{s}", .{sample.name});

        const TokCtx = struct {
            alloc: std.mem.Allocator,
            buf: *std.ArrayList(limn.Token),
            src: []const u8,
            g: ?*const limn.Grammar,
            reg: *const limn.Registry,
        };
        try measure(out, io, label, src.len, 5_000, TokCtx{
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
                const n = c.buf.items.len;
                std.mem.doNotOptimizeAway(&n);
            }
        }.run);
    }

    const EachCtx = struct {
        src: []const u8,
        g: ?*const limn.Grammar,
        reg: *const limn.Registry,
    };
    try measure(out, io, "each_token/go", go_src.len, 5_000, EachCtx{
        .src = go_src,
        .g = reg.lookup("go"),
        .reg = reg,
    }, struct {
        fn run(c: EachCtx) void {
            var total: usize = 0;
            var s = c.src;
            std.mem.doNotOptimizeAway(&s);
            limn.eachToken(s, c.g, c.reg, &total, struct {
                fn onTok(acc: *usize, t: limn.Token) void {
                    acc.* += t.len();
                }
            }.onTok);
            std.mem.doNotOptimizeAway(&total);
        }
    }.run);

    const render_src = try repeatStr(alloc, "package main\n// comment TODO fix\nfunc add(a, b int) int { return a + b }\n", 20);
    defer alloc.free(render_src);

    const RenderCtx = struct {
        alloc: std.mem.Allocator,
        reg: *const limn.Registry,
        src: []const u8,
        ansi_r: limn.render.AnsiRenderer,
        html_r: limn.render.HtmlRenderer,
    };
    const rctx: RenderCtx = .{
        .alloc = alloc,
        .reg = reg,
        .src = render_src,
        .ansi_r = limn.render.AnsiRenderer.init(.{ .theme = &limn.theme.tokyo_night }),
        .html_r = limn.render.HtmlRenderer.init(.{ .theme = &limn.theme.tokyo_night }),
    };

    try measure(out, io, "render::ansi/go", render_src.len, 5_000, rctx, struct {
        fn run(c: RenderCtx) void {
            var s = c.src;
            std.mem.doNotOptimizeAway(&s);
            const res = c.ansi_r.highlight(c.alloc, c.reg, s, "go") catch unreachable;
            std.mem.doNotOptimizeAway(&res);
            c.alloc.free(res);
        }
    }.run);

    try measure(out, io, "render::html/go", render_src.len, 5_000, rctx, struct {
        fn run(c: RenderCtx) void {
            var s = c.src;
            std.mem.doNotOptimizeAway(&s);
            const res = c.html_r.highlight(c.alloc, c.reg, s, "go") catch unreachable;
            std.mem.doNotOptimizeAway(&res);
            c.alloc.free(res);
        }
    }.run);

    try out.flush();
}
