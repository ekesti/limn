const std = @import("std");
const limn = @import("limn");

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

fn stripCaseExt(name: []const u8) []const u8 {
    if (std.mem.lastIndexOfScalar(u8, name, '.')) |dot| {
        if (dot > 0) return name[0..dot];
    }
    return name;
}

fn countCodepoints(slice: []const u8) usize {
    return std.unicode.utf8CountCodepoints(slice) catch slice.len;
}

fn formatSnapshot(alloc: std.mem.Allocator, src: []const u8, toks: []const limn.Token) ![]u8 {
    var out: std.ArrayList(u8) = .empty;
    errdefer out.deinit(alloc);
    if (src.len == 0) return out.toOwnedSlice(alloc);

    var pos: usize = 0;
    var ti: usize = 0;
    while (pos < src.len) {
        const nl_rel = std.mem.indexOfScalar(u8, src[pos..], '\n');
        const has_nl = nl_rel != null;
        const line_end = if (nl_rel) |rel| pos + rel else src.len;
        const next_pos = if (has_nl) line_end + 1 else src.len;
        const line_text = src[pos..line_end];

        if (line_text.len > 0) {
            try out.appendSlice(alloc, "| ");
            try out.appendSlice(alloc, line_text);
            try out.append(alloc, '\n');
        } else {
            try out.appendSlice(alloc, "|\n");
        }

        while (ti < toks.len and toks[ti].end <= pos) ti += 1;
        for (toks[ti..]) |tok| {
            if (tok.start >= next_pos) break;
            if (tok.kind == .plain) continue;
            const seg_start = @max(@as(usize, tok.start), pos);
            const seg_end = @min(@as(usize, tok.end), line_end);
            const covers_nl = has_nl and tok.end > line_end;
            const n_carets = countCodepoints(src[seg_start..seg_end]);
            if (n_carets == 0 and !covers_nl) continue;

            try out.appendSlice(alloc, "  ");
            var idx = pos;
            while (idx < seg_start) {
                const c = src[idx];
                const clen = std.unicode.utf8ByteSequenceLength(c) catch 1;
                try out.append(alloc, if (c == '\t') '\t' else ' ');
                idx = @min(idx + clen, seg_start);
            }
            for (0..n_carets) |_| try out.append(alloc, '^');
            if (covers_nl) try out.append(alloc, '~');
            try out.append(alloc, ' ');
            try out.appendSlice(alloc, tok.kind.asStr());
            try out.append(alloc, '\n');
        }
        pos = next_pos;
    }
    return out.toOwnedSlice(alloc);
}

test "fixtures tokens match 1:1 across all snapshot files" {
    const alloc = std.testing.allocator;
    const io = std.testing.io;
    const reg = limn.lang.all();

    var cases_dir = try std.Io.Dir.cwd().openDir(io, "fixtures/testdata", .{ .iterate = true });
    defer cases_dir.close(io);
    var snaps_dir = try std.Io.Dir.cwd().openDir(io, "fixtures/snapshots", .{ .iterate = true });
    defer snaps_dir.close(io);

    var lang_count: usize = 0;
    var total_cases: usize = 0;

    var lang_it = cases_dir.iterate();
    while (try lang_it.next(io)) |lang_entry| {
        if (lang_entry.kind != .directory) continue;
        const lang_name = lang_entry.name;
        try std.testing.expect(reg.lookup(lang_name) != null);
        lang_count += 1;

        var sub = try cases_dir.openDir(io, lang_name, .{ .iterate = true });
        defer sub.close(io);
        var snap_sub = try snaps_dir.openDir(io, lang_name, .{ .iterate = true });
        defer snap_sub.close(io);

        var case_count_in_lang: usize = 0;
        var file_it = sub.iterate();
        while (try file_it.next(io)) |entry| {
            if (entry.kind != .file or entry.name[0] == '.') continue;
            case_count_in_lang += 1;
            total_cases += 1;

            const stem = stripCaseExt(entry.name);
            const snap_name = try std.fmt.allocPrint(alloc, "{s}.snap", .{stem});
            defer alloc.free(snap_name);

            const src = try sub.readFileAlloc(io, entry.name, alloc, .unlimited);
            defer alloc.free(src);
            const want = try snap_sub.readFileAlloc(io, snap_name, alloc, .unlimited);
            defer alloc.free(want);

            const toks = try reg.tokenize(alloc, src, lang_name);
            defer alloc.free(toks);

            var prev_end: u32 = 0;
            for (toks, 0..) |tok, idx| {
                try std.testing.expectEqual(prev_end, tok.start);
                try std.testing.expect(tok.end > tok.start);
                if (idx > 0) try std.testing.expect(tok.kind != toks[idx - 1].kind);
                prev_end = tok.end;
            }
            try std.testing.expectEqual(@as(usize, prev_end), src.len);

            const got = try formatSnapshot(alloc, src, toks);
            defer alloc.free(got);
            if (!std.mem.eql(u8, got, want)) {
                std.debug.print("\nsnapshot mismatch in {s}/{s}\n--- want ---\n{s}--- got ---\n{s}", .{ lang_name, stem, want, got });
                return error.TestExpectedEqual;
            }
        }

        var snap_count_in_lang: usize = 0;
        var snap_it = snap_sub.iterate();
        while (try snap_it.next(io)) |entry| {
            if (entry.kind == .file and std.mem.endsWith(u8, entry.name, ".snap")) {
                snap_count_in_lang += 1;
            }
        }
        try std.testing.expectEqual(case_count_in_lang, snap_count_in_lang);
    }

    try std.testing.expectEqual(reg.names().len, lang_count);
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

test "fixtures all themes and semantic slots" {
    try std.testing.expect(limn.theme.names.len > 0);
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
