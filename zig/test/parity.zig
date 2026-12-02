const std = @import("std");
const limn = @import("limn");

const op_lang_names: u8 = 1;
const op_tokenize: u8 = 2;
const op_detect: u8 = 3;
const op_render_html: u8 = 4;
const op_render_ansi: u8 = 5;
const op_render_css: u8 = 6;

fn readU32(r: *std.Io.Reader) !u32 {
    var b: [4]u8 = undefined;
    try r.readSliceAll(&b);
    return std.mem.readInt(u32, &b, .little);
}

fn readBytes(alloc: std.mem.Allocator, r: *std.Io.Reader) ![]u8 {
    const n = try readU32(r);
    const buf = try alloc.alloc(u8, n);
    errdefer alloc.free(buf);
    try r.readSliceAll(buf);
    return buf;
}

fn writeU32(w: *std.Io.Writer, v: u32) !void {
    var b: [4]u8 = undefined;
    std.mem.writeInt(u32, &b, v, .little);
    try w.writeAll(&b);
}

fn writeBytes(w: *std.Io.Writer, s: []const u8) !void {
    try writeU32(w, @intCast(s.len));
    try w.writeAll(s);
}

fn lookupTheme(name: []const u8) !?*const limn.theme.Theme {
    if (name.len == 0) return null;
    return limn.theme.byName(name) orelse error.UnknownTheme;
}

pub fn main(init: std.process.Init) !void {
    const io = init.io;
    const alloc = std.heap.smp_allocator;

    var stdin_buf: [64 * 1024]u8 = undefined;
    var stdin_fr: std.Io.File.Reader = .init(.stdin(), io, &stdin_buf);
    const r = &stdin_fr.interface;

    var stdout_buf: [64 * 1024]u8 = undefined;
    var stdout_fw: std.Io.File.Writer = .init(.stdout(), io, &stdout_buf);
    const w = &stdout_fw.interface;

    const reg = limn.lang.all();

    while (true) {
        const op = r.takeByte() catch |err| switch (err) {
            error.EndOfStream => break,
            else => return err,
        };

        switch (op) {
            op_lang_names => {
                const names = reg.names();
                try writeU32(w, @intCast(names.len));
                for (names) |name| {
                    try writeBytes(w, name);
                }
            },
            op_tokenize => {
                const lang_name = try readBytes(alloc, r);
                defer alloc.free(lang_name);
                const src = try readBytes(alloc, r);
                defer alloc.free(src);

                const toks = try reg.tokenize(alloc, src, lang_name);
                defer alloc.free(toks);

                try writeU32(w, @intCast(toks.len));
                var rec: [9]u8 = undefined;
                for (toks) |tok| {
                    std.mem.writeInt(u32, rec[0..4], tok.start, .little);
                    std.mem.writeInt(u32, rec[4..8], tok.end, .little);
                    rec[8] = @backingInt(tok.kind);
                    try w.writeAll(&rec);
                }
            },
            op_detect => {
                const src = try readBytes(alloc, r);
                defer alloc.free(src);
                try writeBytes(w, limn.detect(src));
            },
            op_render_html => {
                const lang_name = try readBytes(alloc, r);
                defer alloc.free(lang_name);
                const src = try readBytes(alloc, r);
                defer alloc.free(src);
                const theme_name = try readBytes(alloc, r);
                defer alloc.free(theme_name);
                const class_prefix = try readBytes(alloc, r);
                defer alloc.free(class_prefix);
                const wrapper: limn.render.HtmlWrapper = switch (try r.takeByte()) {
                    0 => .pre,
                    1 => .code,
                    2 => .none,
                    else => return error.UnknownWrapper,
                };
                const flags = try r.takeByte();
                const hr = limn.render.HtmlRenderer.init(.{
                    .theme = try lookupTheme(theme_name),
                    .classes = (flags & 1) != 0,
                    .class_prefix = class_prefix,
                    .wrapper = wrapper,
                    .line_numbers = (flags & 2) != 0,
                });
                const out = try hr.highlight(alloc, reg, src, lang_name);
                defer alloc.free(out);
                try writeBytes(w, out);
            },
            op_render_ansi => {
                const lang_name = try readBytes(alloc, r);
                defer alloc.free(lang_name);
                const src = try readBytes(alloc, r);
                defer alloc.free(src);
                const theme_name = try readBytes(alloc, r);
                defer alloc.free(theme_name);
                const italic_comments = (try r.takeByte()) != 0;
                const ar = limn.render.AnsiRenderer.init(.{
                    .theme = try lookupTheme(theme_name),
                    .italic_comments = italic_comments,
                });
                const out = try ar.highlight(alloc, reg, src, lang_name);
                defer alloc.free(out);
                try writeBytes(w, out);
            },
            op_render_css => {
                const theme_name = try readBytes(alloc, r);
                defer alloc.free(theme_name);
                const class_prefix = try readBytes(alloc, r);
                defer alloc.free(class_prefix);
                const vars = (try r.takeByte()) != 0;
                const th = (try lookupTheme(theme_name)) orelse return error.MissingTheme;
                const out = if (vars)
                    try limn.render.cssVars(alloc, th, class_prefix)
                else
                    try limn.render.css(alloc, th, class_prefix);
                defer alloc.free(out);
                try writeBytes(w, out);
            },
            else => return error.UnknownOpcode,
        }
    }
    try w.flush();
}
