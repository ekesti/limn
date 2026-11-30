const std = @import("std");
const limn = @import("limn");

test "wordtable comptime and runtime" {
    const wt_ct = comptime limn.WordTable.initComptime(true, &.{
        .{ .kind = .keyword, .words = "SELECT FROM WHERE" },
        .{ .kind = .constant, .words = "TRUE FALSE" },
    });
    try std.testing.expect(!wt_ct.isEmpty());
    try std.testing.expectEqual(limn.TokenKind.keyword, wt_ct.lookup("select"));
    try std.testing.expectEqual(limn.TokenKind.keyword, wt_ct.lookup("From"));
    try std.testing.expectEqual(limn.TokenKind.constant, wt_ct.lookup("true"));
    try std.testing.expectEqual(limn.TokenKind.plain, wt_ct.lookup("missing"));
    try std.testing.expectEqual(limn.TokenKind.plain, wt_ct.lookup(""));

    const alloc = std.testing.allocator;
    const wt_rt = try limn.WordTable.init(alloc, false, &.{
        .{ .kind = .type, .words = "int str" },
    });
    defer wt_rt.deinit();
    try std.testing.expectEqual(limn.TokenKind.type, wt_rt.lookup("int"));
    try std.testing.expectEqual(limn.TokenKind.plain, wt_rt.lookup("INT"));
    try std.testing.expectEqual(limn.TokenKind.plain, wt_rt.lookup("bool"));

    try std.testing.expect(limn.WordTable.empty.isEmpty());
}

fn scanCustomInner(src: []const u8, e: *limn.Emitter) void {
    if (src.len > 0) e.emit(0, src.len, .number);
}

fn scanCustomOuter(src: []const u8, e: *limn.Emitter) void {
    const inner = e.lookup("custom-inner");
    const split = @min(@as(usize, 2), src.len);
    e.emit(0, split, .keyword);
    if (split < src.len) {
        e.embed(src, split, src.len, inner, .string);
    }
}

fn scanRecursive(src: []const u8, e: *limn.Emitter) void {
    e.embed(src, 0, src.len, e.lookup("recurse"), .err);
}

test "registry init with aliases case lookup and streaming" {
    const alloc = std.testing.allocator;
    const reg = try limn.Registry.init(alloc, &.{
        limn.Grammar.init("custom-inner", &scanCustomInner, &.{"ci"}),
    });
    defer reg.deinit();

    const extended = try reg.with(alloc, &.{
        limn.Grammar.init("custom-outer", &scanCustomOuter, &.{"co"}),
        limn.Grammar.init("recurse", &scanRecursive, &.{}),
    });
    defer extended.deinit();

    try std.testing.expect(extended.lookup("CUSTOM-OUTER") != null);
    try std.testing.expect(extended.lookup("co") != null);
    try std.testing.expect(extended.lookup("ci") != null);
    try std.testing.expect(extended.lookup("unknown") == null);

    const toks = try extended.tokenize(alloc, "ab123", "CO");
    defer alloc.free(toks);
    try std.testing.expectEqual(@as(usize, 2), toks.len);
    try std.testing.expectEqual(limn.TokenKind.keyword, toks[0].kind);
    try std.testing.expectEqualStrings("ab", toks[0].text("ab123"));
    try std.testing.expectEqual(limn.TokenKind.number, toks[1].kind);
    try std.testing.expectEqualStrings("123", toks[1].text("ab123"));

    // Verify max embed depth guard does not hang or overflow and uses fallback.
    const rec_toks = try extended.tokenize(alloc, "loop", "recurse");
    defer alloc.free(rec_toks);
    try std.testing.expectEqual(@as(usize, 1), rec_toks.len);
    try std.testing.expectEqual(limn.TokenKind.err, rec_toks[0].kind);

    // eachTokenWhile early termination and tokenizeInto reuse.
    const Ctx = struct { count: usize = 0 };
    var ctx: Ctx = .{};
    extended.eachTokenWhile("a b c", "go", &ctx, struct {
        fn onTok(c: *Ctx, _: limn.Token) bool {
            c.count += 1;
            return c.count < 1;
        }
    }.onTok);
    try std.testing.expectEqual(@as(usize, 1), ctx.count);

    var reusable: std.ArrayList(limn.Token) = .empty;
    defer reusable.deinit(alloc);
    try limn.lang.all().tokenizeInto(alloc, &reusable, "var x = 1", "go");
    try std.testing.expect(reusable.items.len > 0);
    reusable.clearRetainingCapacity();
    try limn.lang.all().tokenizeInto(alloc, &reusable, "const y = 2", "js");
    try std.testing.expect(reusable.items.len > 0);
}

test "splitLines handles single multi-line and empty inputs" {
    const alloc = std.testing.allocator;
    const empty = try limn.splitLines(alloc, "", &.{});
    defer empty.deinit();
    try std.testing.expectEqual(@as(usize, 0), empty.lines.len);

    const src = "/* a\nb */\nlet x = 1\n";
    const toks = try limn.lang.all().tokenize(alloc, src, "js");
    defer alloc.free(toks);

    const lines = try limn.splitLines(alloc, src, toks);
    defer lines.deinit();
    try std.testing.expectEqual(@as(usize, 4), lines.lines.len);
    try std.testing.expectEqualStrings("/* a", lines.lines[0][0].text(src));
    try std.testing.expectEqualStrings("b */", lines.lines[1][0].text(src));
    try std.testing.expectEqual(limn.TokenKind.keyword, lines.lines[2][0].kind);
    try std.testing.expectEqualStrings("let", lines.lines[2][0].text(src));
    try std.testing.expectEqual(@as(usize, 0), lines.lines[3].len);
}

test "adversarial inputs preserve contiguous coverage across all 59 languages" {
    const alloc = std.testing.allocator;
    const reg = limn.lang.all();
    try std.testing.expectEqual(@as(usize, 59), limn.lang.names.len);
    try std.testing.expectEqual(@as(usize, 59), reg.names().len);

    const inputs = [_][]const u8{
        "",
        "\"unterminated",
        "'single\\",
        "`template ${a + {b: 1",
        "/* unclosed /* nested",
        "<html><script>/* unclosed",
        "```go\nunclosed fence",
        "\xff\xfe\xfd\x80",
        "((((((([[[[[[[{{{{{{{",
    };

    for (limn.lang.names) |lang_name| {
        for (inputs) |src| {
            const toks = try reg.tokenize(alloc, src, lang_name);
            defer alloc.free(toks);
            if (src.len == 0) {
                try std.testing.expectEqual(@as(usize, 0), toks.len);
                continue;
            }
            try std.testing.expect(toks.len > 0);
            try std.testing.expectEqual(@as(u32, 0), toks[0].start);
            var prev_end: u32 = 0;
            for (toks) |t| {
                try std.testing.expect(t.start == prev_end);
                try std.testing.expect(t.end > t.start);
                try std.testing.expect(t.end <= @as(u32, @intCast(src.len)));
                prev_end = t.end;
            }
            try std.testing.expectEqual(@as(u32, @intCast(src.len)), prev_end);
        }
    }
}

test "html render handles long class prefix without stack buffer overflow" {
    const alloc = std.testing.allocator;
    const long_prefix = "very_long_class_prefix_that_exceeds_stack_open_tag_buffer_capacity_64";
    const r = limn.render.HtmlRenderer.init(.{
        .classes = true,
        .class_prefix = long_prefix,
    });
    const out = try r.highlight(alloc, limn.lang.all(), "const x = 1", "js");
    defer alloc.free(out);
    try std.testing.expect(std.mem.indexOf(u8, out, "<span class=\"" ++ long_prefix ++ "-kwd\">const</span>") != null);
    try std.testing.expect(std.mem.indexOf(u8, out, "<span class=\"" ++ long_prefix ++ "-num\">1</span>") != null);
}

test "detectIn restricts candidates to registry" {
    const alloc = std.testing.allocator;
    var sub = try limn.Registry.init(alloc, &.{ limn.lang.go().*, limn.lang.js().*, limn.lang.c().* });
    defer sub.deinit();

    try std.testing.expectEqualStrings("js", limn.detectIn("export interface User { id: string }\nconst x: number = 1;", &sub));
    try std.testing.expectEqualStrings("c", limn.detectIn("#include <iostream>\nint main() { std::cout << 1; }\n", &sub));
    try std.testing.expectEqualStrings("go", limn.detectIn("package main\nfunc main() {}\n", &sub));
    const py = limn.detectIn("#!/usr/bin/env python3\ndef foo(x):\n    return x + 1\n", &sub);
    try std.testing.expect(std.mem.eql(u8, py, "plain") or sub.lookup(py) != null);
    try std.testing.expectEqualStrings("plain", limn.detectIn("just a plain sentence without code markers.", &sub));

    var empty = try limn.Registry.init(alloc, &.{});
    defer empty.deinit();
    try std.testing.expectEqualStrings("plain", limn.detectIn("package main\nfunc main() {}\n", &empty));

    const sample = "package main\nfunc main() {}\n";
    try std.testing.expectEqualStrings(limn.detect(sample), limn.detectIn(sample, limn.lang.all()));
}
