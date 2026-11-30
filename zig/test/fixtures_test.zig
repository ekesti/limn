const std = @import("std");
const limn = @import("limn");

const TokenItem = struct {
    start: u32,
    end: u32,
    kind: []const u8,
};

const TokenFixture = struct {
    name: []const u8,
    lang: []const u8,
    src: []const u8,
    tokens: []const TokenItem,
};

const DetectFixture = struct {
    name: []const u8,
    src: []const u8,
    want: []const u8,
};

const RenderFixture = struct {
    name: []const u8,
    op: []const u8,
    lang: []const u8 = "",
    theme: []const u8 = "",
    src: []const u8 = "",
    classes: bool = false,
    classPrefix: []const u8 = "",
    wrapper: []const u8 = "",
    lineNumbers: bool = false,
    italicComments: bool = false,
    want: []const u8,
};

test "fixtures tokens match 1:1 across all files" {
    const alloc = std.testing.allocator;
    const io = std.testing.io;
    const reg = limn.lang.all();

    var dir = try std.Io.Dir.cwd().openDir(io, "fixtures/tokens", .{ .iterate = true });
    defer dir.close(io);

    var file_count: usize = 0;
    var total_cases: usize = 0;

    var it = dir.iterate();
    while (try it.next(io)) |entry| {
        if (!std.mem.endsWith(u8, entry.name, ".json")) continue;
        file_count += 1;

        const bytes = try dir.readFileAlloc(io, entry.name, alloc, .unlimited);
        defer alloc.free(bytes);

        const parsed = try std.json.parseFromSlice([]const TokenFixture, alloc, bytes, .{
            .ignore_unknown_fields = true,
        });
        defer parsed.deinit();

        for (parsed.value) |tc| {
            total_cases += 1;
            const got = try reg.tokenize(alloc, tc.src, tc.lang);
            defer alloc.free(got);

            if (got.len != tc.tokens.len) {
                std.debug.print(
                    "\ntoken count mismatch in {s}/{s} ({s}): got {d}, want {d}\n",
                    .{ entry.name, tc.name, tc.lang, got.len, tc.tokens.len },
                );
                return error.TestExpectedEqual;
            }
            for (got, tc.tokens, 0..) |g, w, idx| {
                const ok = g.start == w.start and g.end == w.end and std.mem.eql(u8, g.kind.asStr(), w.kind);
                if (!ok) {
                    std.debug.print(
                        "\ntoken[{d}] mismatch in {s}/{s} ({s}): got=({d},{d},{s}) want=({d},{d},{s}) text={s}\n",
                        .{ idx, entry.name, tc.name, tc.lang, g.start, g.end, g.kind.asStr(), w.start, w.end, w.kind, g.text(tc.src) },
                    );
                    return error.TestExpectedEqual;
                }
            }
        }
    }

    try std.testing.expect(file_count >= 7);
    try std.testing.expect(total_cases > 0);
}

test "fixtures detect match 1:1" {
    const alloc = std.testing.allocator;
    const io = std.testing.io;

    const bytes = try std.Io.Dir.cwd().readFileAlloc(io, "fixtures/detect.json", alloc, .unlimited);
    defer alloc.free(bytes);

    const parsed = try std.json.parseFromSlice([]const DetectFixture, alloc, bytes, .{
        .ignore_unknown_fields = true,
    });
    defer parsed.deinit();

    try std.testing.expect(parsed.value.len > 0);
    for (parsed.value) |tc| {
        const got = limn.detect(tc.src);
        if (!std.mem.eql(u8, got, tc.want)) {
            std.debug.print("\ndetect mismatch in {s}: got='{s}' want='{s}'\n", .{ tc.name, got, tc.want });
            return error.TestExpectedEqual;
        }
    }
}

test "fixtures render match 1:1" {
    const alloc = std.testing.allocator;
    const io = std.testing.io;
    const reg = limn.lang.all();

    const bytes = try std.Io.Dir.cwd().readFileAlloc(io, "fixtures/render.json", alloc, .unlimited);
    defer alloc.free(bytes);

    const parsed = try std.json.parseFromSlice([]const RenderFixture, alloc, bytes, .{
        .ignore_unknown_fields = true,
    });
    defer parsed.deinit();

    try std.testing.expect(parsed.value.len > 0);
    for (parsed.value) |tc| {
        const th: ?*const limn.theme.Theme = if (tc.theme.len == 0)
            null
        else
            limn.theme.byName(tc.theme) orelse return error.UnknownTheme;

        const got = if (std.mem.eql(u8, tc.op, "html")) blk: {
            const wrapper: limn.render.HtmlWrapper = if (tc.wrapper.len == 0 or std.mem.eql(u8, tc.wrapper, "pre"))
                .pre
            else if (std.mem.eql(u8, tc.wrapper, "code"))
                .code
            else if (std.mem.eql(u8, tc.wrapper, "none"))
                .none
            else
                return error.UnknownWrapper;
            const r = limn.render.HtmlRenderer.init(.{
                .theme = th,
                .classes = tc.classes,
                .class_prefix = tc.classPrefix,
                .wrapper = wrapper,
                .line_numbers = tc.lineNumbers,
            });
            break :blk try r.highlight(alloc, reg, tc.src, tc.lang);
        } else if (std.mem.eql(u8, tc.op, "ansi")) blk: {
            const r = limn.render.AnsiRenderer.init(.{
                .theme = th,
                .italic_comments = tc.italicComments,
            });
            break :blk try r.highlight(alloc, reg, tc.src, tc.lang);
        } else if (std.mem.eql(u8, tc.op, "css"))
            try limn.render.css(alloc, th.?, tc.classPrefix)
        else if (std.mem.eql(u8, tc.op, "css_vars"))
            try limn.render.cssVars(alloc, th.?, tc.classPrefix)
        else
            return error.UnknownRenderOp;
        defer alloc.free(got);

        try std.testing.expectEqualStrings(tc.want, got);
    }
}

test "fixtures all 26 themes and semantic slots" {
    try std.testing.expectEqual(@as(usize, 26), limn.theme.names.len);
    for (limn.theme.names) |name| {
        const th = limn.theme.byName(name) orelse return error.MissingTheme;
        try std.testing.expectEqualStrings(name, th.name);
        try std.testing.expect(th.bg.hex.len > 0 and th.bg.rgb != null);
        try std.testing.expect(th.fg.hex.len > 0 and th.fg.rgb != null);
        try std.testing.expect(th.numbers.hex.len > 0 and th.numbers.rgb != null);
        for (limn.semantic_kinds) |kind| {
            const slot = th.tokens[kind.index()];
            try std.testing.expect(slot.hex.len > 0 and slot.rgb != null);
        }
    }
    try std.testing.expect(limn.theme.byName("TOKYO-NIGHT") != null);
    try std.testing.expectEqual(&limn.theme.undefined_theme, limn.theme.byName("undefined-theme").?);
}
