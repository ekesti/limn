const std = @import("std");
const engine = @import("../engine.zig");
const theme = @import("../theme.zig");
const token = @import("../token.zig");

pub const HtmlWrapper = enum(u8) {
    pre = 0,
    code = 1,
    none = 2,
};

pub const HtmlOptions = struct {
    theme: ?*const theme.Theme = null,
    classes: bool = false,
    class_prefix: []const u8 = "",
    wrapper: HtmlWrapper = .pre,
    line_numbers: bool = false,
};

const OpenTags = struct {
    const Entry = union(enum) {
        none,
        cached: struct { start: u16, len: u16 },
        overflow,
    };

    buf: [token.kind_count * 96]u8 = undefined,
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
            const style = if (opts.theme) |th| th.styles[kind.index()] else theme.FontStyle.none;
            if (col.len == 0 and style.isEmpty()) continue;

            const SliceWriter = struct {
                buf: []u8,
                len: usize = 0,
                fn write(self: *@This(), s: []const u8) bool {
                    if (self.len + s.len > self.buf.len) return false;
                    @memcpy(self.buf[self.len..][0..s.len], s);
                    self.len += s.len;
                    return true;
                }
            };
            var w: SliceWriter = .{ .buf = tags.buf[pos..] };
            const write_ok = blk: {
                if (!w.write("<span style=\"")) break :blk false;
                var first = true;
                if (col.len > 0) {
                    if (!w.write("color:") or !w.write(col)) break :blk false;
                    first = false;
                }
                if (style.bold) {
                    if (!first and !w.write(";")) break :blk false;
                    if (!w.write("font-weight:bold")) break :blk false;
                    first = false;
                }
                if (style.italic) {
                    if (!first and !w.write(";")) break :blk false;
                    if (!w.write("font-style:italic")) break :blk false;
                    first = false;
                }
                if (style.underline) {
                    if (!first and !w.write(";")) break :blk false;
                    if (!w.write("text-decoration:underline")) break :blk false;
                }
                if (!w.write("\">")) break :blk false;
                break :blk true;
            };
            if (!write_ok) {
                tags.entries[kind.index()] = .overflow;
                continue;
            }
            tags.entries[kind.index()] = .{ .cached = .{ .start = @intCast(pos), .len = @intCast(w.len) } };
            pos += w.len;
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
        const style = if (opts.theme) |th| th.styles[kind.index()] else theme.FontStyle.none;
        if (col.len == 0 and style.isEmpty()) return;
        try out.appendSlice(allocator, "<span style=\"");
        var first = true;
        if (col.len > 0) {
            try out.appendSlice(allocator, "color:");
            try out.appendSlice(allocator, col);
            first = false;
        }
        if (style.bold) {
            if (!first) try out.append(allocator, ';');
            try out.appendSlice(allocator, "font-weight:bold");
            first = false;
        }
        if (style.italic) {
            if (!first) try out.append(allocator, ';');
            try out.appendSlice(allocator, "font-style:italic");
            first = false;
        }
        if (style.underline) {
            if (!first) try out.append(allocator, ';');
            try out.appendSlice(allocator, "text-decoration:underline");
        }
        try out.appendSlice(allocator, "\">");
    }
};

/// Reusable HTML renderer with precomputed per-token open tags.
pub const HtmlRenderer = struct {
    opts: HtmlOptions,
    prefix: []const u8,
    line_numbers: bool,
    open_tags: OpenTags,

    pub fn init(opts: HtmlOptions) HtmlRenderer {
        return .{
            .opts = opts,
            .prefix = if (opts.class_prefix.len == 0) "limn" else opts.class_prefix,
            .line_numbers = opts.line_numbers and opts.wrapper == .pre,
            .open_tags = OpenTags.build(opts),
        };
    }

    /// Tokenizes src using reg and appends HTML markup to out.
    pub fn appendHighlight(
        self: *const HtmlRenderer,
        allocator: std.mem.Allocator,
        out: *std.ArrayList(u8),
        reg: *const engine.Registry,
        src: []const u8,
        lang: []const u8,
    ) !void {
        const per_byte: usize = if (self.opts.classes) 7 else 10;
        try out.ensureTotalCapacity(allocator, out.items.len + src.len * per_byte + 256);

        try self.begin(allocator, out, src, lang);

        const Ctx = struct {
            alloc: std.mem.Allocator,
            out: *std.ArrayList(u8),
            src: []const u8,
            renderer: *const HtmlRenderer,
            esc: HtmlEscaper,
            oom: bool = false,
        };
        var ctx: Ctx = .{
            .alloc = allocator,
            .out = out,
            .src = src,
            .renderer = self,
            .esc = HtmlEscaper.init(src),
        };
        const EmitterCb = struct {
            fn onToken(c: *Ctx, t: token.Token) bool {
                c.renderer.emitToken(c.alloc, c.out, c.src, t, &c.esc) catch {
                    c.oom = true;
                    return false;
                };
                return true;
            }
        };
        engine.eachTokenWhile(src, reg.lookup(lang), reg, &ctx, EmitterCb.onToken);
        if (ctx.oom) return error.OutOfMemory;

        try self.end(allocator, out);
    }

    /// Tokenizes src using reg and returns newly allocated HTML markup.
    pub fn highlight(
        self: *const HtmlRenderer,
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

    /// Appends HTML markup for pre-computed tokens of src to out.
    pub fn append(
        self: *const HtmlRenderer,
        allocator: std.mem.Allocator,
        out: *std.ArrayList(u8),
        src: []const u8,
        tokens: []const token.Token,
    ) !void {
        try out.ensureTotalCapacity(allocator, out.items.len + src.len * 3 + tokens.len * 36 + 256);
        try self.begin(allocator, out, src, "");
        var esc = HtmlEscaper.init(src);
        for (tokens) |t| {
            try self.emitToken(allocator, out, src, t, &esc);
        }
        try self.end(allocator, out);
    }

    /// Renders pre-computed tokens for src and returns newly allocated HTML markup.
    pub fn render(
        self: *const HtmlRenderer,
        allocator: std.mem.Allocator,
        src: []const u8,
        tokens: []const token.Token,
    ) ![]u8 {
        var out: std.ArrayList(u8) = .empty;
        errdefer out.deinit(allocator);
        try self.append(allocator, &out, src, tokens);
        return out.toOwnedSlice(allocator);
    }

    fn begin(
        self: *const HtmlRenderer,
        allocator: std.mem.Allocator,
        out: *std.ArrayList(u8),
        src: []const u8,
        lang: []const u8,
    ) !void {
        if (self.opts.wrapper == .none) return;
        const tag: []const u8 = if (self.opts.wrapper == .code) "code" else "pre";
        try out.append(allocator, '<');
        try out.appendSlice(allocator, tag);
        try out.appendSlice(allocator, " class=\"");
        try out.appendSlice(allocator, self.prefix);
        if (lang.len > 0) {
            try out.append(allocator, ' ');
            try out.appendSlice(allocator, self.prefix);
            try out.appendSlice(allocator, "-lang-");
            try appendEscapedAttr(allocator, out, lang);
        }
        if (self.line_numbers) {
            try out.append(allocator, ' ');
            try out.appendSlice(allocator, self.prefix);
            try out.appendSlice(allocator, "-numbered");
        }
        try out.append(allocator, '"');
        if (lang.len > 0) {
            try out.appendSlice(allocator, " data-lang=\"");
            try appendEscapedAttr(allocator, out, lang);
            try out.append(allocator, '"');
        }
        if (!self.opts.classes) {
            try self.appendBlockStyleAttr(allocator, out);
        }
        try out.append(allocator, '>');

        if (self.opts.wrapper == .pre) {
            if (self.line_numbers) {
                var lines: usize = 1;
                for (src) |c| {
                    if (c == '\n') lines += 1;
                }
                try self.appendGutter(allocator, out, lines);
            }
            try out.appendSlice(allocator, "<code>");
        }
    }

    fn appendBlockStyleAttr(
        self: *const HtmlRenderer,
        allocator: std.mem.Allocator,
        out: *std.ArrayList(u8),
    ) !void {
        const has_pre = self.opts.wrapper == .pre;
        const has_theme = if (self.opts.theme) |th|
            th.scheme.asStr().len > 0 or th.bg.hex.len > 0 or th.fg.hex.len > 0
        else
            false;
        if (!has_pre and !has_theme) return;

        try out.appendSlice(allocator, " style=\"");
        var first = true;
        if (has_pre) {
            if (self.line_numbers) {
                try out.appendSlice(allocator, "display:flex");
                first = false;
            }
            if (!first) try out.append(allocator, ';');
            try out.appendSlice(allocator, "white-space:pre;overflow:auto");
            first = false;
        }
        if (self.opts.theme) |th| {
            const scheme = th.scheme.asStr();
            if (scheme.len > 0) {
                if (!first) try out.append(allocator, ';');
                try out.appendSlice(allocator, "color-scheme:");
                try out.appendSlice(allocator, scheme);
                first = false;
            }
            if (th.bg.hex.len > 0) {
                if (!first) try out.append(allocator, ';');
                try out.appendSlice(allocator, "background:");
                try out.appendSlice(allocator, th.bg.hex);
                first = false;
            }
            if (th.fg.hex.len > 0) {
                if (!first) try out.append(allocator, ';');
                try out.appendSlice(allocator, "color:");
                try out.appendSlice(allocator, th.fg.hex);
            }
        }
        try out.append(allocator, '"');
    }

    fn appendGutter(
        self: *const HtmlRenderer,
        allocator: std.mem.Allocator,
        out: *std.ArrayList(u8),
        lines: usize,
    ) !void {
        try out.appendSlice(allocator, "<span class=\"");
        try out.appendSlice(allocator, self.prefix);
        try out.appendSlice(allocator, "-numbers\" aria-hidden=\"true\"");
        if (!self.opts.classes) {
            try out.appendSlice(allocator, " style=\"padding-right:1em;text-align:right;user-select:none");
            if (self.opts.theme) |th| {
                const col = themeNumColor(th);
                if (col.len > 0) {
                    try out.appendSlice(allocator, ";color:");
                    try out.appendSlice(allocator, col);
                }
            }
            try out.append(allocator, '"');
        }
        try out.append(allocator, '>');
        var i: usize = 1;
        while (i <= lines) : (i += 1) {
            if (i > 1) try out.append(allocator, '\n');
            try out.print(allocator, "{d}", .{i});
        }
        try out.appendSlice(allocator, "</span>");
    }

    fn emitToken(
        self: *const HtmlRenderer,
        allocator: std.mem.Allocator,
        out: *std.ArrayList(u8),
        src: []const u8,
        t: token.Token,
        esc: *HtmlEscaper,
    ) !void {
        const start: usize = t.start;
        const end_pos: usize = t.end;
        const text = src[start..end_pos];
        const clean = esc.isClean(start, end_pos);
        switch (self.open_tags.entries[t.kind.index()]) {
            .none => {
                if (clean) {
                    try out.appendSlice(allocator, text);
                } else {
                    try appendEscapedHtml(allocator, out, text);
                    esc.advancePast(src, start, end_pos);
                }
            },
            .cached => |sp| {
                const open = self.open_tags.buf[sp.start .. sp.start + sp.len];
                if (clean) {
                    try out.ensureUnusedCapacity(allocator, open.len + text.len + 7);
                    out.appendSliceAssumeCapacity(open);
                    out.appendSliceAssumeCapacity(text);
                    out.appendSliceAssumeCapacity("</span>");
                } else {
                    try out.appendSlice(allocator, open);
                    try appendEscapedHtml(allocator, out, text);
                    try out.appendSlice(allocator, "</span>");
                    esc.advancePast(src, start, end_pos);
                }
            },
            .overflow => {
                try OpenTags.appendOpenTag(allocator, out, self.opts, t.kind);
                if (clean) {
                    try out.appendSlice(allocator, text);
                } else {
                    try appendEscapedHtml(allocator, out, text);
                    esc.advancePast(src, start, end_pos);
                }
                try out.appendSlice(allocator, "</span>");
            },
        }
    }

    fn end(self: *const HtmlRenderer, allocator: std.mem.Allocator, out: *std.ArrayList(u8)) !void {
        switch (self.opts.wrapper) {
            .pre => try out.appendSlice(allocator, "</code></pre>"),
            .code => try out.appendSlice(allocator, "</code>"),
            .none => {},
        }
    }
};

/// Appends stylesheet rules for th matching HtmlRenderer with classes = true.
pub fn appendCss(allocator: std.mem.Allocator, out: *std.ArrayList(u8), th: *const theme.Theme, prefix_in: []const u8) !void {
    const prefix = if (prefix_in.len == 0) "limn" else prefix_in;
    const scheme = th.scheme.asStr();
    if (scheme.len > 0 or th.bg.hex.len > 0 or th.fg.hex.len > 0) {
        try out.print(allocator, ".{s} {{", .{prefix});
        if (scheme.len > 0) try out.print(allocator, " color-scheme: {s};", .{scheme});
        if (th.bg.hex.len > 0) try out.print(allocator, " background: {s};", .{th.bg.hex});
        if (th.fg.hex.len > 0) try out.print(allocator, " color: {s};", .{th.fg.hex});
        try out.appendSlice(allocator, " }\n");
    }
    const num = themeNumColor(th);
    if (num.len > 0) {
        try out.print(allocator, ".{s}-numbers {{ color: {s}; }}\n", .{ prefix, num });
    }
    for (token.semantic_kinds) |kind| {
        const col = th.tokens[kind.index()].hex;
        const style = th.styles[kind.index()];
        if (col.len == 0 and style.isEmpty()) continue;
        try out.print(allocator, ".{s}-{s} {{", .{ prefix, kind.asStr() });
        if (col.len > 0) try out.print(allocator, " color: {s};", .{col});
        if (style.bold) try out.appendSlice(allocator, " font-weight: bold;");
        if (style.italic) try out.appendSlice(allocator, " font-style: italic;");
        if (style.underline) try out.appendSlice(allocator, " text-decoration: underline;");
        try out.appendSlice(allocator, " }\n");
    }
}

/// Generates stylesheet rules for th matching HtmlRenderer with classes = true.
pub fn css(allocator: std.mem.Allocator, th: *const theme.Theme, prefix: []const u8) ![]u8 {
    var out: std.ArrayList(u8) = .empty;
    errdefer out.deinit(allocator);
    try appendCss(allocator, &out, th, prefix);
    return out.toOwnedSlice(allocator);
}

/// Appends --<prefix>-* CSS custom property declarations for th.
pub fn appendCssVars(allocator: std.mem.Allocator, out: *std.ArrayList(u8), th: *const theme.Theme, prefix_in: []const u8) !void {
    const prefix = if (prefix_in.len == 0) "limn" else prefix_in;
    if (th.bg.hex.len > 0) try out.print(allocator, "--{s}-bg: {s};\n", .{ prefix, th.bg.hex });
    if (th.fg.hex.len > 0) try out.print(allocator, "--{s}-fg: {s};\n", .{ prefix, th.fg.hex });
    const num = themeNumColor(th);
    if (num.len > 0) try out.print(allocator, "--{s}-numbers: {s};\n", .{ prefix, num });
    for (token.semantic_kinds) |kind| {
        const col = th.tokens[kind.index()].hex;
        if (col.len == 0) continue;
        try out.print(allocator, "--{s}-{s}: {s};\n", .{ prefix, kind.asStr(), col });
    }
}

/// Generates --<prefix>-* CSS custom property declarations for th.
pub fn cssVars(allocator: std.mem.Allocator, th: *const theme.Theme, prefix: []const u8) ![]u8 {
    var out: std.ArrayList(u8) = .empty;
    errdefer out.deinit(allocator);
    try appendCssVars(allocator, &out, th, prefix);
    return out.toOwnedSlice(allocator);
}

/// Appends stylesheet rules referencing --<prefix>-* CSS custom properties emitted by cssVars.
pub fn appendCssVarRules(allocator: std.mem.Allocator, out: *std.ArrayList(u8), prefix_in: []const u8) !void {
    const prefix = if (prefix_in.len == 0) "limn" else prefix_in;
    try out.print(allocator, ".{s} {{ background: var(--{s}-bg); color: var(--{s}-fg); }}\n", .{ prefix, prefix, prefix });
    try out.print(allocator, ".{s}-numbers {{ color: var(--{s}-numbers); }}\n", .{ prefix, prefix });
    for (token.semantic_kinds) |kind| {
        const name = kind.asStr();
        if (kind == .comment) {
            try out.print(allocator, ".{s}-{s} {{ color: var(--{s}-{s}); font-style: italic; }}\n", .{ prefix, name, prefix, name });
        } else {
            try out.print(allocator, ".{s}-{s} {{ color: var(--{s}-{s}); }}\n", .{ prefix, name, prefix, name });
        }
    }
}

/// Generates stylesheet rules referencing --<prefix>-* CSS custom properties emitted by cssVars.
pub fn cssVarRules(allocator: std.mem.Allocator, prefix: []const u8) ![]u8 {
    var out: std.ArrayList(u8) = .empty;
    errdefer out.deinit(allocator);
    try appendCssVarRules(allocator, &out, prefix);
    return out.toOwnedSlice(allocator);
}

fn themeNumColor(th: *const theme.Theme) []const u8 {
    return if (th.numbers.hex.len > 0) th.numbers.hex else th.tokens[token.TokenKind.comment.index()].hex;
}

const HtmlEscaper = struct {
    pos: usize,
    amp: usize,
    lt: usize,
    gt: usize,
    next: usize,

    inline fn findFrom(src: []const u8, from: usize, ch: u8) usize {
        if (from >= src.len) return src.len;
        return std.mem.indexOfScalarPos(u8, src, from, ch) orelse src.len;
    }

    inline fn init(src: []const u8) HtmlEscaper {
        const amp = findFrom(src, 0, '&');
        const lt = findFrom(src, 0, '<');
        const gt = findFrom(src, 0, '>');
        return .{
            .pos = 0,
            .amp = amp,
            .lt = lt,
            .gt = gt,
            .next = @min(amp, @min(lt, gt)),
        };
    }

    inline fn isClean(self: HtmlEscaper, start: usize, end_pos: usize) bool {
        return start >= self.pos and end_pos <= self.next;
    }

    inline fn advancePast(self: *HtmlEscaper, src: []const u8, start: usize, end_pos: usize) void {
        if (start < self.pos) return;
        self.pos = end_pos;
        if (self.amp < end_pos) self.amp = findFrom(src, end_pos, '&');
        if (self.lt < end_pos) self.lt = findFrom(src, end_pos, '<');
        if (self.gt < end_pos) self.gt = findFrom(src, end_pos, '>');
        self.next = @min(self.amp, @min(self.lt, self.gt));
    }
};

fn appendEscapedHtml(allocator: std.mem.Allocator, out: *std.ArrayList(u8), s: []const u8) !void {
    var last: usize = 0;
    for (s, 0..) |c, i| {
        if (c > '>') continue;
        const rep: []const u8 = switch (c) {
            '&' => "&amp;",
            '<' => "&lt;",
            '>' => "&gt;",
            else => continue,
        };
        try out.appendSlice(allocator, s[last..i]);
        try out.appendSlice(allocator, rep);
        last = i + 1;
    }
    try out.appendSlice(allocator, s[last..]);
}

fn appendEscapedAttr(allocator: std.mem.Allocator, out: *std.ArrayList(u8), s: []const u8) !void {
    for (s) |c| {
        switch (c) {
            '&' => try out.appendSlice(allocator, "&amp;"),
            '<' => try out.appendSlice(allocator, "&lt;"),
            '>' => try out.appendSlice(allocator, "&gt;"),
            '"' => try out.appendSlice(allocator, "&#34;"),
            else => try out.append(allocator, c),
        }
    }
}
