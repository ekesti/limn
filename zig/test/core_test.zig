const std = @import("std");
const limn = @import("limn");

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

test "adversarial inputs preserve contiguous coverage across all languages" {
    const alloc = std.testing.allocator;
    const reg = limn.lang.all();
    try std.testing.expect(limn.lang.names.len > 0);
    try std.testing.expectEqual(limn.lang.names.len, reg.names().len);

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

test "all themes and semantic slots" {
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

    const custom = limn.theme.tokyo_night
        .withToken(.comment, "#666666")
        .withStyle(.comment, limn.theme.FontStyle.none)
        .withStyle(.keyword, .{ .bold = true, .underline = true });
    try std.testing.expectEqualStrings("#666666", custom.tokens[limn.TokenKind.comment.index()].hex);
    const hr = limn.render.HtmlRenderer.init(.{ .theme = &custom });
    const html = try hr.highlight(std.testing.allocator, limn.lang.all(), "const x = 1 // hi", "js");
    defer std.testing.allocator.free(html);
    try std.testing.expect(std.mem.indexOf(u8, html, "style=\"color:#bb9af7;font-weight:bold;text-decoration:underline\"") != null);
    try std.testing.expect(std.mem.indexOf(u8, html, "style=\"color:#666666\"") != null);
    try std.testing.expect(std.mem.indexOf(u8, html, "font-style:italic") == null);

    const ar = limn.render.AnsiRenderer.init(.{ .theme = &custom });
    const ansi = try ar.highlight(std.testing.allocator, limn.lang.all(), "const x = 1 // hi", "js");
    defer std.testing.allocator.free(ansi);
    try std.testing.expect(std.mem.indexOf(u8, ansi, "\x1b[1;4;38;2;187;154;247mconst\x1b[0m") != null);
    try std.testing.expect(std.mem.indexOf(u8, ansi, "\x1b[38;2;102;102;102m// hi\x1b[0m") != null);

    const rules = try limn.render.cssVarRules(std.testing.allocator, "");
    defer std.testing.allocator.free(rules);
    try std.testing.expect(std.mem.indexOf(u8, rules, ".limn { background: var(--limn-bg); color: var(--limn-fg); }") != null);
    try std.testing.expect(std.mem.indexOf(u8, rules, ".limn-cmnt { color: var(--limn-cmnt); font-style: italic; }") != null);
}

fn coalescePush(alloc: std.mem.Allocator, list: *std.ArrayList(limn.Token), t: limn.Token) !void {
    if (list.items.len > 0) {
        const last = &list.items[list.items.len - 1];
        if (last.kind == t.kind and last.end == t.start) {
            last.end = t.end;
            return;
        }
    }
    try list.append(alloc, t);
}

fn sliceTokensFrom(alloc: std.mem.Allocator, full: []const limn.Token, off: u32) ![]limn.Token {
    var out: std.ArrayList(limn.Token) = .empty;
    errdefer out.deinit(alloc);
    for (full) |t| {
        if (t.end <= off) continue;
        const start = if (t.start < off) off else t.start;
        try coalescePush(alloc, &out, limn.Token.init(start, t.end, t.kind));
    }
    return out.toOwnedSlice(alloc);
}

test "scanFrom checkpoint parity across all 361 fixtures" {
    const alloc = std.testing.allocator;
    const reg = limn.lang.all();

    const io = std.testing.io;
    var cases_dir = try std.Io.Dir.cwd().openDir(io, "fixtures/testdata", .{ .iterate = true });
    defer cases_dir.close(io);

    const CpEntry = struct { off: u32, cp: limn.Checkpoint };
    const CollectCtx = struct {
        alloc: std.mem.Allocator,
        toks: *std.ArrayList(limn.Token),
        cps: *std.ArrayList(CpEntry),
        oom: bool = false,
    };

    var total_fixtures: usize = 0;
    var total_checkpoints: usize = 0;

    var lang_it = cases_dir.iterate();
    while (try lang_it.next(io)) |lang_ent| {
        if (lang_ent.kind != .directory) continue;
        const lang_name = lang_ent.name;
        var lang_dir = try cases_dir.openDir(io, lang_name, .{ .iterate = true });
        defer lang_dir.close(io);

        var file_it = lang_dir.iterate();
        while (try file_it.next(io)) |f_ent| {
            if (f_ent.kind != .file or f_ent.name[0] == '.') continue;
            total_fixtures += 1;

            const src = try lang_dir.readFileAlloc(io, f_ent.name, alloc, .limited(4 * 1024 * 1024));
            defer alloc.free(src);

            const full = try reg.tokenize(alloc, src, lang_name);
            defer alloc.free(full);

            var collected: std.ArrayList(limn.Token) = .empty;
            defer collected.deinit(alloc);
            var cps: std.ArrayList(CpEntry) = .empty;
            defer cps.deinit(alloc);

            var cctx: CollectCtx = .{ .alloc = alloc, .toks = &collected, .cps = &cps };
            reg.scanFrom(
                src,
                0,
                limn.Checkpoint.initial,
                lang_name,
                &cctx,
                struct {
                    fn onTok(c: *CollectCtx, t: limn.Token) void {
                        coalescePush(c.alloc, c.toks, t) catch {
                            c.oom = true;
                        };
                    }
                }.onTok,
                struct {
                    fn onCp(c: *CollectCtx, off: u32, cp: limn.Checkpoint) bool {
                        c.cps.append(c.alloc, .{ .off = off, .cp = cp }) catch {
                            c.oom = true;
                            return false;
                        };
                        return true;
                    }
                }.onCp,
            );
            try std.testing.expect(!cctx.oom);
            try std.testing.expectEqualSlices(limn.Token, full, collected.items);

            const step = @max(@as(usize, 1), cps.items.len / 8);
            var idx: usize = 0;
            while (idx < cps.items.len) : (idx += step) {
                const entry = cps.items[idx];
                total_checkpoints += 1;

                var resumed: std.ArrayList(limn.Token) = .empty;
                defer resumed.deinit(alloc);
                var rctx: CollectCtx = .{ .alloc = alloc, .toks = &resumed, .cps = &cps };
                reg.scanFrom(
                    src[entry.off..],
                    entry.off,
                    entry.cp,
                    lang_name,
                    &rctx,
                    struct {
                        fn onTok(c: *CollectCtx, t: limn.Token) void {
                            c.toks.append(c.alloc, t) catch {
                                c.oom = true;
                            };
                        }
                    }.onTok,
                    null,
                );
                try std.testing.expect(!rctx.oom);
                const expected = try sliceTokensFrom(alloc, full, entry.off);
                defer alloc.free(expected);
                try std.testing.expectEqualSlices(limn.Token, expected, resumed.items);
            }
        }
    }
    try std.testing.expect(total_fixtures >= 300);
    try std.testing.expect(total_checkpoints > 500);
}

test "scanFrom Tier 2 embedded HTML Markdown Bash heredoc and early stop" {
    const alloc = std.testing.allocator;
    const reg = limn.lang.all();

    const CpEntry = struct { off: u32, cp: limn.Checkpoint };
    const CollectCtx = struct {
        alloc: std.mem.Allocator,
        toks: *std.ArrayList(limn.Token),
        cps: *std.ArrayList(CpEntry),
        stop_off: u32 = 0,
        stop_target: ?CpEntry = null,
    };

    // 1. HTML <script> + early stop on checkpoint convergence
    const html_src =
        "<!doctype html>\n" ++
        "<html><body>\n" ++
        "<script>\n" ++
        "const a = 1;\n" ++
        "/* block\n" ++
        "   comment */\n" ++
        "const b = 2;\n" ++
        "</script>\n" ++
        "<div>tail</div>\n" ++
        "</body></html>\n";

    var html_toks: std.ArrayList(limn.Token) = .empty;
    defer html_toks.deinit(alloc);
    var html_cps: std.ArrayList(CpEntry) = .empty;
    defer html_cps.deinit(alloc);
    var hctx: CollectCtx = .{ .alloc = alloc, .toks = &html_toks, .cps = &html_cps };
    reg.scanFrom(
        html_src,
        0,
        limn.Checkpoint.initial,
        "html",
        &hctx,
        struct {
            fn onTok(c: *CollectCtx, t: limn.Token) void {
                c.toks.append(c.alloc, t) catch {};
            }
        }.onTok,
        struct {
            fn onCp(c: *CollectCtx, off: u32, cp: limn.Checkpoint) bool {
                c.cps.append(c.alloc, .{ .off = off, .cp = cp }) catch return false;
                return true;
            }
        }.onCp,
    );

    const script_start: u32 = @intCast(std.mem.indexOf(u8, html_src, "const a").?);
    const script_end: u32 = @intCast(std.mem.indexOf(u8, html_src, "</script>").?);
    var first_in: ?CpEntry = null;
    var second_in: ?CpEntry = null;
    for (html_cps.items) |entry| {
        if (entry.off >= script_start and entry.off < script_end) {
            if (first_in == null) {
                first_in = entry;
            } else if (second_in == null) {
                second_in = entry;
                break;
            }
        }
    }
    try std.testing.expect(first_in != null and second_in != null);
    try std.testing.expect(!first_in.?.cp.isInitial());

    var stop_toks: std.ArrayList(limn.Token) = .empty;
    defer stop_toks.deinit(alloc);
    var sctx: CollectCtx = .{
        .alloc = alloc,
        .toks = &stop_toks,
        .cps = &html_cps,
        .stop_target = second_in.?,
    };
    reg.scanFrom(
        html_src[first_in.?.off..],
        first_in.?.off,
        first_in.?.cp,
        "html",
        &sctx,
        struct {
            fn onTok(c: *CollectCtx, t: limn.Token) void {
                c.toks.append(c.alloc, t) catch {};
            }
        }.onTok,
        struct {
            fn onCp(c: *CollectCtx, off: u32, cp: limn.Checkpoint) bool {
                if (c.stop_target) |tgt| {
                    if (off == tgt.off and cp.eql(tgt.cp)) {
                        c.stop_off = off;
                        return false;
                    }
                }
                return true;
            }
        }.onCp,
    );
    try std.testing.expectEqual(second_in.?.off, sctx.stop_off);
    try std.testing.expect(stop_toks.items.len > 0);
    try std.testing.expectEqual(first_in.?.off, stop_toks.items[0].start);
    try std.testing.expectEqual(second_in.?.off, stop_toks.items[stop_toks.items.len - 1].end);

    // 2. Depth-2 nested embed: Markdown -> HTML -> <script> -> JS
    const md_src =
        "# Title\n" ++
        "```html\n" ++
        "<div>\n" ++
        "<script>\n" ++
        "let x = 1;\n" ++
        "let y = 2;\n" ++
        "</script>\n" ++
        "</div>\n" ++
        "```\n" ++
        "after\n";
    const md_full = try reg.tokenize(alloc, md_src, "md");
    defer alloc.free(md_full);
    var md_cps: std.ArrayList(CpEntry) = .empty;
    defer md_cps.deinit(alloc);
    var dummy_toks: std.ArrayList(limn.Token) = .empty;
    defer dummy_toks.deinit(alloc);
    var mctx: CollectCtx = .{ .alloc = alloc, .toks = &dummy_toks, .cps = &md_cps };
    reg.scanFrom(
        md_src,
        0,
        limn.Checkpoint.initial,
        "md",
        &mctx,
        struct {
            fn onTok(_: *CollectCtx, _: limn.Token) void {}
        }.onTok,
        struct {
            fn onCp(c: *CollectCtx, off: u32, cp: limn.Checkpoint) bool {
                c.cps.append(c.alloc, .{ .off = off, .cp = cp }) catch return false;
                return true;
            }
        }.onCp,
    );
    const y_off: u32 = @intCast(std.mem.indexOf(u8, md_src, "let y = 2;").?);
    var deep_cp: ?limn.Checkpoint = null;
    for (md_cps.items) |entry| {
        if (entry.off == y_off) {
            deep_cp = entry.cp;
            break;
        }
    }
    try std.testing.expect(deep_cp != null);

    var md_resumed: std.ArrayList(limn.Token) = .empty;
    defer md_resumed.deinit(alloc);
    var mrctx: CollectCtx = .{ .alloc = alloc, .toks = &md_resumed, .cps = &md_cps };
    reg.scanFrom(
        md_src[y_off..],
        y_off,
        deep_cp.?,
        "md",
        &mrctx,
        struct {
            fn onTok(c: *CollectCtx, t: limn.Token) void {
                c.toks.append(c.alloc, t) catch {};
            }
        }.onTok,
        null,
    );
    const expected_md = try sliceTokensFrom(alloc, md_full, y_off);
    defer alloc.free(expected_md);
    try std.testing.expectEqualSlices(limn.Token, expected_md, md_resumed.items);

    // 3. Bash self-mode heredoc
    const sh_src = "cat <<EOF\nhello $USER\nworld $HOME\nEOF\necho done\n";
    const sh_full = try reg.tokenize(alloc, sh_src, "bash");
    defer alloc.free(sh_full);
    var sh_cps: std.ArrayList(CpEntry) = .empty;
    defer sh_cps.deinit(alloc);
    var shctx: CollectCtx = .{ .alloc = alloc, .toks = &dummy_toks, .cps = &sh_cps };
    reg.scanFrom(
        sh_src,
        0,
        limn.Checkpoint.initial,
        "bash",
        &shctx,
        struct {
            fn onTok(_: *CollectCtx, _: limn.Token) void {}
        }.onTok,
        struct {
            fn onCp(c: *CollectCtx, off: u32, cp: limn.Checkpoint) bool {
                c.cps.append(c.alloc, .{ .off = off, .cp = cp }) catch return false;
                return true;
            }
        }.onCp,
    );
    const world_off: u32 = @intCast(std.mem.indexOf(u8, sh_src, "world $HOME").?);
    var sh_mid_cp: ?limn.Checkpoint = null;
    for (sh_cps.items) |entry| {
        if (entry.off == world_off) {
            sh_mid_cp = entry.cp;
            break;
        }
    }
    try std.testing.expect(sh_mid_cp != null);

    var sh_resumed: std.ArrayList(limn.Token) = .empty;
    defer sh_resumed.deinit(alloc);
    var shrctx: CollectCtx = .{ .alloc = alloc, .toks = &sh_resumed, .cps = &sh_cps };
    limn.scanFrom(
        sh_src[world_off..],
        world_off,
        sh_mid_cp.?,
        reg.lookup("bash"),
        reg,
        &shrctx,
        struct {
            fn onTok(c: *CollectCtx, t: limn.Token) void {
                c.toks.append(c.alloc, t) catch {};
            }
        }.onTok,
        null,
    );
    const expected_sh = try sliceTokensFrom(alloc, sh_full, world_off);
    defer alloc.free(expected_sh);
    try std.testing.expectEqualSlices(limn.Token, expected_sh, sh_resumed.items);
}

test "custom scanner checkpoints and new languages (fish, sass, wxss)" {
    const alloc = std.testing.allocator;
    const custom = limn.Grammar.init("hostlang", struct {
        fn scan(src: []const u8, e: *limn.Emitter) void {
            var in_comment = e.resumeState().len > 0;
            var i: usize = 0;
            while (i < src.len) {
                if (in_comment) {
                    const start = i;
                    while (i < src.len) {
                        if (src[i] == '\n') {
                            i += 1;
                            e.emit(start, i, .comment);
                            if (!e.checkpoint(i, &[_]u8{1})) return;
                            break;
                        }
                        if (i + 1 < src.len and src[i] == '*' and src[i + 1] == '/') {
                            i += 2;
                            in_comment = false;
                            e.emit(start, i, .comment);
                            break;
                        }
                        i += 1;
                    }
                    if (i == src.len and in_comment) e.emit(start, i, .comment);
                    continue;
                }
                if (src[i] == '\n') {
                    i += 1;
                    if (!e.checkpoint(i, &.{})) return;
                    continue;
                }
                if (i + 1 < src.len and src[i] == '/' and src[i + 1] == '*') {
                    in_comment = true;
                    e.emit(i, i + 2, .comment);
                    i += 2;
                    continue;
                }
                i += 1;
            }
        }
    }.scan, &.{});

    var reg = try limn.lang.all().with(alloc, &.{custom});
    defer reg.deinit();
    try std.testing.expectEqualStrings("fish", reg.lookup("fish").?.name);
    try std.testing.expectEqualStrings("sass", reg.lookup("sass").?.name);
    try std.testing.expectEqualStrings("css", reg.lookup("wxss").?.name);

    const src = "a\n/* c1\nc2\n*/ b\n";
    const CpEntry = struct { off: u32, cp: limn.Checkpoint };
    const Ctx = struct {
        alloc: std.mem.Allocator,
        toks: *std.ArrayList(limn.Token),
        cps: *std.ArrayList(CpEntry),
    };
    var toks: std.ArrayList(limn.Token) = .empty;
    defer toks.deinit(alloc);
    var cps: std.ArrayList(CpEntry) = .empty;
    defer cps.deinit(alloc);
    var ctx: Ctx = .{ .alloc = alloc, .toks = &toks, .cps = &cps };
    reg.scanFrom(
        src,
        0,
        .initial,
        "hostlang",
        &ctx,
        struct {
            fn onTok(c: *Ctx, t: limn.Token) void {
                c.toks.append(c.alloc, t) catch {};
            }
        }.onTok,
        struct {
            fn onCp(c: *Ctx, off: u32, cp: limn.Checkpoint) bool {
                c.cps.append(c.alloc, .{ .off = off, .cp = cp }) catch {};
                return true;
            }
        }.onCp,
    );
    try std.testing.expectEqual(@as(usize, 4), cps.items.len);
    try std.testing.expect(cps.items[0].cp.isInitial());
    try std.testing.expect(!cps.items[1].cp.isInitial());
    try std.testing.expect(cps.items[1].cp.eql(cps.items[2].cp));
    try std.testing.expect(cps.items[3].cp.isInitial());

    const c2_off: u32 = @intCast(std.mem.indexOf(u8, src, "c2").?);
    var resumed: std.ArrayList(limn.Token) = .empty;
    defer resumed.deinit(alloc);
    var rctx: Ctx = .{ .alloc = alloc, .toks = &resumed, .cps = &cps };
    reg.scanFrom(
        src[c2_off..],
        c2_off,
        cps.items[1].cp,
        "hostlang",
        &rctx,
        struct {
            fn onTok(c: *Ctx, t: limn.Token) void {
                c.toks.append(c.alloc, t) catch {};
            }
        }.onTok,
        null,
    );
    try std.testing.expect(resumed.items.len > 0);
    try std.testing.expectEqual(limn.TokenKind.comment, resumed.items[0].kind);
    try std.testing.expectEqual(c2_off, resumed.items[0].start);

    // Custom scanner inside VM embed does not emit bare custom checkpoints, and untracked embed preserves resumeState.
    const State = struct {
        var saw_embed_wants: bool = false;
        var preserved: bool = false;
    };
    State.saw_embed_wants = false;
    State.preserved = false;
    const plug = limn.Grammar.init("plugcp", struct {
        fn scan(s: []const u8, e: *limn.Emitter) void {
            if (e.wantsCheckpoints()) State.saw_embed_wants = true;
            e.emit(0, s.len, .string);
            _ = e.checkpoint(s.len, "x");
        }
    }.scan, &.{});
    const host = limn.Grammar.init("hostembed", struct {
        fn scan(s: []const u8, e: *limn.Emitter) void {
            e.embed(s, 0, @min(5, s.len), e.lookup("js"), .plain);
            if (std.mem.eql(u8, e.resumeState(), "s7")) State.preserved = true;
            e.emit(0, s.len, .comment);
            _ = e.checkpoint(1, "bad");
            _ = e.checkpoint(s.len, "s7");
        }
    }.scan, &.{});
    var reg2 = try limn.lang.all().with(alloc, &.{ plug, host });
    defer reg2.deinit();

    const noopTok = struct {
        fn onTok(_: *Ctx, _: limn.Token) void {}
    }.onTok;

    const md_src = "```plugcp\nfirst\nsecond\n```\n";
    const sec_off: u32 = @intCast(std.mem.indexOf(u8, md_src, "second").?);
    var md_cps: std.ArrayList(CpEntry) = .empty;
    defer md_cps.deinit(alloc);
    var md_ctx: Ctx = .{ .alloc = alloc, .toks = &toks, .cps = &md_cps };
    reg2.scanFrom(md_src, 0, .initial, "md", &md_ctx, noopTok, struct {
        fn onCp(c: *Ctx, off: u32, cp: limn.Checkpoint) bool {
            c.cps.append(c.alloc, .{ .off = off, .cp = cp }) catch {};
            return true;
        }
    }.onCp);
    try std.testing.expect(!State.saw_embed_wants);
    for (md_cps.items) |entry| try std.testing.expect(entry.off != sec_off);

    var host_cps: std.ArrayList(CpEntry) = .empty;
    defer host_cps.deinit(alloc);
    var hctx: Ctx = .{ .alloc = alloc, .toks = &toks, .cps = &host_cps };
    reg2.scanFrom("const a = 1\n", 0, .initial, "hostembed", &hctx, noopTok, struct {
        fn onCp(c: *Ctx, off: u32, cp: limn.Checkpoint) bool {
            c.cps.append(c.alloc, .{ .off = off, .cp = cp }) catch {};
            return true;
        }
    }.onCp);
    try std.testing.expectEqual(@as(usize, 1), host_cps.items.len);
    try std.testing.expectEqual(@as(u32, 12), host_cps.items[0].off);
    reg2.scanFrom("const b = 2\n", 12, host_cps.items[0].cp, "hostembed", &hctx, noopTok, null);
    try std.testing.expect(State.preserved);
}
