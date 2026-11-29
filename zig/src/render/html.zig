const std = @import("std");
const engine = @import("../engine.zig");
const theme = @import("../theme.zig");
const token = @import("../token.zig");

const default_font = "normal 15px ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace";

pub const HtmlOptions = struct {
    lang: []const u8 = "",
    theme: ?*const theme.Theme = null,
    classes: bool = false,
    class_prefix: []const u8 = "",
    inline_code: bool = false,
    hide_line_numbers: bool = false,
};

const HtmlMode = enum {
    inline_code,
    oneline,
    multiline,

    fn asStr(self: HtmlMode) []const u8 {
        return switch (self) {
            .inline_code => "inline",
            .oneline => "oneline",
            .multiline => "multiline",
        };
    }
};

const OpenTags = struct {
    const Entry = union(enum) {
        none,
        cached: struct { start: u16, len: u16 },
        overflow,
    };

    buf: [token.kind_count * 64]u8 = undefined,
    entries: [token.kind_count]Entry = @splat(.none),

    fn build(opts: HtmlOptions) OpenTags {
        var tags: OpenTags = .{};
        const prefix = if (opts.class_prefix.len == 0) "limn" else opts.class_prefix;
        var pos: usize = 0;

        for (token.semantic_kinds) |kind| {
            if (opts.classes) {
                const s = std.fmt.bufPrint(tags.buf[pos..], "<span class=\"{s}-{s}\">", .{ prefix, kind.asStr() }) catch {
                    tags.entries[kind.index()] = .overflow;
                    continue;
                };
                tags.entries[kind.index()] = .{ .cached = .{ .start = @intCast(pos), .len = @intCast(s.len) } };
                pos += s.len;
                continue;
            }

            const col = if (opts.theme) |th| th.tokens[kind.index()].hex else "";
            if (col.len == 0 and kind != .comment) continue;

            const s = if (col.len > 0 and kind == .comment)
                std.fmt.bufPrint(tags.buf[pos..], "<span style=\"color:{s};font-style:italic\">", .{col})
            else if (col.len > 0)
                std.fmt.bufPrint(tags.buf[pos..], "<span style=\"color:{s}\">", .{col})
            else
                std.fmt.bufPrint(tags.buf[pos..], "<span style=\"font-style:italic\">", .{});

            const slice = s catch {
                tags.entries[kind.index()] = .overflow;
                continue;
            };
            tags.entries[kind.index()] = .{ .cached = .{ .start = @intCast(pos), .len = @intCast(slice.len) } };
            pos += slice.len;
        }
        return tags;
    }

    fn appendOpenTag(allocator: std.mem.Allocator, out: *std.ArrayList(u8), opts: HtmlOptions, kind: token.TokenKind) !void {
        const prefix = if (opts.class_prefix.len == 0) "limn" else opts.class_prefix;
        if (opts.classes) {
            try out.print(allocator, "<span class=\"{s}-{s}\">", .{ prefix, kind.asStr() });
            return;
        }
        const col = if (opts.theme) |th| th.tokens[kind.index()].hex else "";
        if (col.len > 0 and kind == .comment) {
            try out.print(allocator, "<span style=\"color:{s};font-style:italic\">", .{col});
        } else if (col.len > 0) {
            try out.print(allocator, "<span style=\"color:{s}\">", .{col});
        } else {
            try out.appendSlice(allocator, "<span style=\"font-style:italic\">");
        }
    }
};

/// Appends self-contained HTML markup for src tokenized with reg to out.
pub fn appendHtml(
    allocator: std.mem.Allocator,
    out: *std.ArrayList(u8),
    reg: *const engine.Registry,
    src: []const u8,
    opts: HtmlOptions,
) !void {
    const per_byte: usize = if (opts.classes) 7 else 10;
    try out.ensureTotalCapacity(allocator, out.items.len + src.len * per_byte + 512);

    const open_tags = OpenTags.build(opts);
    const mode: HtmlMode = if (opts.inline_code)
        .inline_code
    else if (std.mem.indexOfScalar(u8, src, '\n') != null)
        .multiline
    else
        .oneline;
    const tag: []const u8 = if (opts.inline_code) "code" else "div";

    try beginHtml(allocator, out, src, opts, mode, tag);

    const Ctx = struct {
        alloc: std.mem.Allocator,
        out: *std.ArrayList(u8),
        src: []const u8,
        opts: HtmlOptions,
        open_tags: *const OpenTags,
        oom: bool = false,
    };
    var ctx: Ctx = .{
        .alloc = allocator,
        .out = out,
        .src = src,
        .opts = opts,
        .open_tags = &open_tags,
    };
    const EmitterCb = struct {
        fn onToken(c: *Ctx, t: token.Token) bool {
            emitHtmlToken(c.alloc, c.out, c.src, t, c.opts, c.open_tags) catch {
                c.oom = true;
                return false;
            };
            return true;
        }
    };
    engine.eachTokenWhile(src, reg.lookup(opts.lang), reg, &ctx, EmitterCb.onToken);
    if (ctx.oom) return error.OutOfMemory;

    try endHtml(allocator, out, mode == .multiline, tag);
}

/// Tokenizes src using reg and returns newly allocated self-contained HTML markup.
pub fn html(allocator: std.mem.Allocator, reg: *const engine.Registry, src: []const u8, opts: HtmlOptions) ![]u8 {
    var out: std.ArrayList(u8) = .empty;
    errdefer out.deinit(allocator);
    try appendHtml(allocator, &out, reg, src, opts);
    return out.toOwnedSlice(allocator);
}

/// Renders pre-computed tokens for src as newly allocated self-contained HTML markup.
pub fn htmlTokens(allocator: std.mem.Allocator, src: []const u8, tokens: []const token.Token, opts: HtmlOptions) ![]u8 {
    var out: std.ArrayList(u8) = try .initCapacity(allocator, src.len * 3 + tokens.len * 36 + 512);
    errdefer out.deinit(allocator);

    const open_tags = OpenTags.build(opts);
    const mode: HtmlMode = if (opts.inline_code)
        .inline_code
    else if (std.mem.indexOfScalar(u8, src, '\n') != null)
        .multiline
    else
        .oneline;
    const tag: []const u8 = if (opts.inline_code) "code" else "div";

    try beginHtml(allocator, &out, src, opts, mode, tag);
    for (tokens) |t| {
        try emitHtmlToken(allocator, &out, src, t, opts, &open_tags);
    }
    try endHtml(allocator, &out, mode == .multiline, tag);
    return out.toOwnedSlice(allocator);
}

fn beginHtml(
    allocator: std.mem.Allocator,
    out: *std.ArrayList(u8),
    src: []const u8,
    opts: HtmlOptions,
    mode: HtmlMode,
    tag: []const u8,
) !void {
    const lang = if (opts.lang.len == 0) "plain" else opts.lang;
    const prefix = if (opts.class_prefix.len == 0) "limn" else opts.class_prefix;

    try out.append(allocator, '<');
    try out.appendSlice(allocator, tag);
    try out.appendSlice(allocator, " class=\"");
    try out.appendSlice(allocator, prefix);
    try out.append(allocator, ' ');
    try out.appendSlice(allocator, prefix);
    try out.appendSlice(allocator, "-lang-");
    try appendEscapedAttr(allocator, out, lang);
    try out.append(allocator, ' ');
    try out.appendSlice(allocator, prefix);
    try out.append(allocator, '-');
    try out.appendSlice(allocator, mode.asStr());
    try out.appendSlice(allocator, "\" data-lang=\"");
    try appendEscapedAttr(allocator, out, lang);
    try out.append(allocator, '"');
    if (!opts.classes) {
        try out.appendSlice(allocator, " style=\"");
        try appendBlockStyle(allocator, out, opts, mode);
        try out.append(allocator, '"');
    }
    try out.append(allocator, '>');

    if (mode == .multiline) {
        if (opts.classes) {
            try out.appendSlice(allocator, "<div class=\"");
            try out.appendSlice(allocator, prefix);
            try out.appendSlice(allocator, "-scroll\">");
        } else {
            try out.appendSlice(allocator, "<div style=\"display:flex;overflow:auto\">");
        }
        if (!opts.hide_line_numbers) {
            var lines: usize = 1;
            for (src) |b| {
                if (b == '\n') lines += 1;
            }
            try appendGutter(allocator, out, lines, prefix, opts);
        }
        if (opts.classes) {
            try out.appendSlice(allocator, "<div class=\"");
            try out.appendSlice(allocator, prefix);
            try out.appendSlice(allocator, "-code\">");
        } else {
            try out.appendSlice(allocator, "<div style=\"flex:1;outline:none\">");
        }
    }
}

fn emitHtmlToken(
    allocator: std.mem.Allocator,
    out: *std.ArrayList(u8),
    src: []const u8,
    t: token.Token,
    opts: HtmlOptions,
    open_tags: *const OpenTags,
) !void {
    const text = t.text(src);
    switch (open_tags.entries[t.kind.index()]) {
        .none => try appendEscapedHtml(allocator, out, text),
        .cached => |c| {
            try out.appendSlice(allocator, open_tags.buf[c.start .. c.start + c.len]);
            try appendEscapedHtml(allocator, out, text);
            try out.appendSlice(allocator, "</span>");
        },
        .overflow => {
            try OpenTags.appendOpenTag(allocator, out, opts, t.kind);
            try appendEscapedHtml(allocator, out, text);
            try out.appendSlice(allocator, "</span>");
        },
    }
}

fn endHtml(allocator: std.mem.Allocator, out: *std.ArrayList(u8), multiline: bool, tag: []const u8) !void {
    if (multiline) {
        try out.appendSlice(allocator, "</div></div>");
    }
    try out.appendSlice(allocator, "</");
    try out.appendSlice(allocator, tag);
    try out.append(allocator, '>');
}

fn appendBlockStyle(allocator: std.mem.Allocator, out: *std.ArrayList(u8), opts: HtmlOptions, mode: HtmlMode) !void {
    try out.appendSlice(allocator, "white-space:pre;box-sizing:border-box;max-width:min(100%,100vw);font:");
    try out.appendSlice(allocator, default_font);
    try out.appendSlice(allocator, ";line-height:1.5;");

    if (opts.theme) |th| {
        try out.appendSlice(allocator, "color-scheme:");
        try out.appendSlice(allocator, th.scheme.asStr());
        try out.append(allocator, ';');
        if (!th.bg.isEmpty()) {
            try out.appendSlice(allocator, "background:");
            try out.appendSlice(allocator, th.bg.hex);
            try out.append(allocator, ';');
        }
        if (!th.fg.isEmpty()) {
            try out.appendSlice(allocator, "color:");
            try out.appendSlice(allocator, th.fg.hex);
            try out.append(allocator, ';');
        }
    }

    switch (mode) {
        .inline_code => try out.appendSlice(allocator, "display:inline-block;margin:0;padding:2px 5px;border-radius:5px"),
        .oneline => try out.appendSlice(allocator, "margin:10px 0;padding:12px 10px;border-radius:10px"),
        .multiline => try out.appendSlice(allocator, "margin:10px 0;padding:20px 16px;border-radius:10px"),
    }
}

fn appendGutter(allocator: std.mem.Allocator, out: *std.ArrayList(u8), lines: usize, prefix: []const u8, opts: HtmlOptions) !void {
    try out.appendSlice(allocator, "<div class=\"");
    try out.appendSlice(allocator, prefix);
    try out.appendSlice(allocator, "-numbers\"");
    if (!opts.classes) {
        try out.appendSlice(allocator, " style=\"padding-left:5px;padding-right:12px;text-align:right;opacity:0.5;user-select:none;color:");
        const col: []const u8 = if (opts.theme) |th| blk: {
            const c = themeNumColor(th);
            break :blk if (c.len == 0) "inherit" else c;
        } else "inherit";
        try out.appendSlice(allocator, col);
        try out.append(allocator, '"');
    }
    try out.append(allocator, '>');
    for (1..lines + 1) |line_no| {
        try out.print(allocator, "<div>{d}</div>", .{line_no});
    }
    try out.appendSlice(allocator, "</div>");
}

fn themeNumColor(th: *const theme.Theme) []const u8 {
    if (!th.numbers.isEmpty()) return th.numbers.hex;
    return th.tokens[token.TokenKind.comment.index()].hex;
}

/// Appends stylesheet rules for th matching html(..., .{ .classes = true }) to out.
pub fn appendCss(allocator: std.mem.Allocator, out: *std.ArrayList(u8), th: *const theme.Theme, prefix_in: []const u8) !void {
    const prefix = if (prefix_in.len == 0) "limn" else prefix_in;
    try out.ensureTotalCapacity(allocator, out.items.len + 768);

    try out.print(allocator, ".{s} {{ color-scheme: {s};", .{ prefix, th.scheme.asStr() });
    if (!th.bg.isEmpty()) {
        try out.print(allocator, " background: {s};", .{th.bg.hex});
    }
    if (!th.fg.isEmpty()) {
        try out.print(allocator, " color: {s};", .{th.fg.hex});
    }
    try out.appendSlice(allocator, " }\n");

    const num = themeNumColor(th);
    if (num.len > 0) {
        try out.print(allocator, ".{s}-numbers {{ color: {s}; }}\n", .{ prefix, num });
    }

    for (token.semantic_kinds) |kind| {
        const col = th.tokens[kind.index()].hex;
        if (col.len == 0 and kind != .comment) continue;
        try out.print(allocator, ".{s}-{s} {{", .{ prefix, kind.asStr() });
        if (col.len > 0) {
            try out.print(allocator, " color: {s};", .{col});
        }
        if (kind == .comment) {
            try out.appendSlice(allocator, " font-style: italic;");
        }
        try out.appendSlice(allocator, " }\n");
    }
}

/// Generates stylesheet rules for th matching html(..., .{ .classes = true }).
pub fn css(allocator: std.mem.Allocator, th: *const theme.Theme, prefix_in: []const u8) ![]u8 {
    var out: std.ArrayList(u8) = .empty;
    errdefer out.deinit(allocator);
    try appendCss(allocator, &out, th, prefix_in);
    return out.toOwnedSlice(allocator);
}

/// Appends --<prefix>-* CSS custom property declarations for th to out.
pub fn appendCssVars(allocator: std.mem.Allocator, out: *std.ArrayList(u8), th: *const theme.Theme, prefix_in: []const u8) !void {
    const prefix = if (prefix_in.len == 0) "limn" else prefix_in;
    try out.ensureTotalCapacity(allocator, out.items.len + 512);

    if (!th.bg.isEmpty()) {
        try out.print(allocator, "--{s}-bg: {s};\n", .{ prefix, th.bg.hex });
    }
    if (!th.fg.isEmpty()) {
        try out.print(allocator, "--{s}-fg: {s};\n", .{ prefix, th.fg.hex });
    }
    const num = themeNumColor(th);
    if (num.len > 0) {
        try out.print(allocator, "--{s}-numbers: {s};\n", .{ prefix, num });
    }
    for (token.semantic_kinds) |kind| {
        const col = th.tokens[kind.index()].hex;
        if (col.len > 0) {
            try out.print(allocator, "--{s}-{s}: {s};\n", .{ prefix, kind.asStr(), col });
        }
    }
}

/// Generates --<prefix>-* CSS custom property declarations for th.
pub fn cssVars(allocator: std.mem.Allocator, th: *const theme.Theme, prefix_in: []const u8) ![]u8 {
    var out: std.ArrayList(u8) = .empty;
    errdefer out.deinit(allocator);
    try appendCssVars(allocator, &out, th, prefix_in);
    return out.toOwnedSlice(allocator);
}

fn appendEscapedHtml(allocator: std.mem.Allocator, dst: *std.ArrayList(u8), s: []const u8) !void {
    var last: usize = 0;
    for (s, 0..) |c, i| {
        if (c > '>') continue;
        const rep: []const u8 = switch (c) {
            '&' => "&amp;",
            '<' => "&lt;",
            '>' => "&gt;",
            else => continue,
        };
        try dst.appendSlice(allocator, s[last..i]);
        try dst.appendSlice(allocator, rep);
        last = i + 1;
    }
    try dst.appendSlice(allocator, s[last..]);
}

fn appendEscapedAttr(allocator: std.mem.Allocator, dst: *std.ArrayList(u8), s: []const u8) !void {
    var last: usize = 0;
    for (s, 0..) |c, i| {
        if (c > '>') continue;
        const rep: []const u8 = switch (c) {
            '&' => "&amp;",
            '<' => "&lt;",
            '>' => "&gt;",
            '"' => "&#34;",
            else => continue,
        };
        try dst.appendSlice(allocator, s[last..i]);
        try dst.appendSlice(allocator, rep);
        last = i + 1;
    }
    try dst.appendSlice(allocator, s[last..]);
}
