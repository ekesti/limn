const std = @import("std");
const limn = @import("limn");

const c_alloc = std.heap.c_allocator;

comptime {
    std.debug.assert(@sizeOf(limn.Token) == 12);
    std.debug.assert(@alignOf(limn.Token) == 4);
    std.debug.assert(@offsetOf(limn.Token, "start") == 0);
    std.debug.assert(@offsetOf(limn.Token, "end") == 4);
    std.debug.assert(@offsetOf(limn.Token, "kind") == 8);
}

pub const LimnTokens = extern struct {
    ptr: ?[*]limn.Token,
    len: usize,
};

pub const LimnString = extern struct {
    ptr: ?[*]u8,
    len: usize,
};

pub const LimnCustomTheme = extern struct {
    scheme: ?[*:0]const u8,
    bg: ?[*:0]const u8,
    fg: ?[*:0]const u8,
    numbers: ?[*:0]const u8,
    tokens: [limn.kind_count]?[*:0]const u8,
    styles: [limn.kind_count]u8,
};

pub const LimnHtmlOptions = extern struct {
    lang: ?[*]const u8,
    lang_len: usize,
    theme: ?[*]const u8,
    theme_len: usize,
    classes: bool,
    class_prefix: ?[*]const u8,
    class_prefix_len: usize,
    wrapper: u8,
    line_numbers: bool,
    custom_theme: ?*const LimnCustomTheme,
};

pub const LimnTokenCb = ?*const fn (tok: *const limn.Token, userdata: ?*anyopaque) callconv(.c) bool;

inline fn sliceFromC(ptr: ?[*]const u8, len: usize) []const u8 {
    if (ptr == null or len == 0) return "";
    return ptr.?[0..len];
}

inline fn sliceFromCStr(ptr: ?[*:0]const u8) []const u8 {
    return if (ptr) |p| std.mem.span(p) else "";
}

fn themeFromCustom(c: *const LimnCustomTheme) limn.theme.Theme {
    const scheme_str = sliceFromCStr(c.scheme);
    const scheme: limn.theme.ColorScheme = if (std.ascii.eqlIgnoreCase(scheme_str, "light")) .light else .dark;
    var tokens: limn.theme.Palette = @splat(limn.theme.Color.empty);
    var styles: limn.theme.StylePalette = @splat(limn.theme.FontStyle.none);
    for (1..limn.kind_count) |k| {
        const s = sliceFromCStr(c.tokens[k]);
        if (s.len > 0) tokens[k] = limn.theme.Color.init(s);
        styles[k] = limn.theme.FontStyle.fromBits(c.styles[k]);
    }
    return .{
        .name = "custom",
        .scheme = scheme,
        .bg = limn.theme.Color.init(sliceFromCStr(c.bg)),
        .fg = limn.theme.Color.init(sliceFromCStr(c.fg)),
        .numbers = limn.theme.Color.init(sliceFromCStr(c.numbers)),
        .tokens = tokens,
        .styles = styles,
    };
}

fn finishCString(out: *std.ArrayList(u8)) LimnString {
    const owned = out.toOwnedSliceSentinel(c_alloc, 0) catch return .{ .ptr = null, .len = 0 };
    return .{ .ptr = owned.ptr, .len = owned.len };
}

fn resolveRequiredTheme(ptr: ?[*]const u8, len: usize) ?*const limn.theme.Theme {
    const name = sliceFromC(ptr, len);
    if (name.len == 0) return &limn.theme.tokyo_night;
    return limn.theme.byName(name);
}

export fn limn_kind_name(kind: u8) callconv(.c) ?[*:0]const u8 {
    if (kind >= limn.kind_count) return null;
    return limn.kind_names[kind].ptr;
}

export fn limn_lang_count() callconv(.c) usize {
    return limn.lang.names.len;
}

export fn limn_lang_name(index: usize) callconv(.c) ?[*:0]const u8 {
    if (index >= limn.lang.names.len) return null;
    return limn.lang.names[index].ptr;
}

export fn limn_has_lang(name: ?[*]const u8, name_len: usize) callconv(.c) bool {
    return limn.lang.all().lookup(sliceFromC(name, name_len)) != null;
}

export fn limn_theme_count() callconv(.c) usize {
    return limn.theme.names.len;
}

export fn limn_theme_name(index: usize) callconv(.c) ?[*:0]const u8 {
    if (index >= limn.theme.names.len) return null;
    return limn.theme.names[index].ptr;
}

export fn limn_has_theme(name: ?[*]const u8, name_len: usize) callconv(.c) bool {
    return limn.theme.byName(sliceFromC(name, name_len)) != null;
}

export fn limn_detect(src: ?[*]const u8, src_len: usize, out_len: ?*usize) callconv(.c) [*:0]const u8 {
    const detected = limn.detect(sliceFromC(src, src_len));
    if (out_len) |p| p.* = detected.len;
    return detected.ptr;
}

export fn limn_each_token(
    src: ?[*]const u8,
    src_len: usize,
    lang: ?[*]const u8,
    lang_len: usize,
    cb: LimnTokenCb,
    userdata: ?*anyopaque,
) callconv(.c) void {
    const callback = cb orelse return;
    const Ctx = struct {
        cb_fn: *const fn (tok: *const limn.Token, userdata: ?*anyopaque) callconv(.c) bool,
        ud: ?*anyopaque,
    };
    var ctx: Ctx = .{ .cb_fn = callback, .ud = userdata };
    const Bridge = struct {
        fn onToken(c: *Ctx, t: limn.Token) bool {
            return c.cb_fn(&t, c.ud);
        }
    };
    limn.lang.all().eachTokenWhile(sliceFromC(src, src_len), sliceFromC(lang, lang_len), &ctx, Bridge.onToken);
}

export fn limn_tokenize(
    src: ?[*]const u8,
    src_len: usize,
    lang: ?[*]const u8,
    lang_len: usize,
) callconv(.c) LimnTokens {
    const toks = limn.lang.all().tokenize(c_alloc, sliceFromC(src, src_len), sliceFromC(lang, lang_len)) catch {
        return .{ .ptr = null, .len = 0 };
    };
    if (toks.len == 0) return .{ .ptr = null, .len = 0 };
    return .{ .ptr = toks.ptr, .len = toks.len };
}

export fn limn_tokens_free(tokens: LimnTokens) callconv(.c) void {
    if (tokens.ptr) |ptr| {
        if (tokens.len > 0) c_alloc.free(ptr[0..tokens.len]);
    }
}

export fn limn_render_html(
    src: ?[*]const u8,
    src_len: usize,
    opts_ptr: ?*const LimnHtmlOptions,
) callconv(.c) LimnString {
    var html_opts: limn.render.HtmlOptions = .{};
    var custom_storage: limn.theme.Theme = undefined;
    var lang: []const u8 = "";
    if (opts_ptr) |opts| {
        const th: ?*const limn.theme.Theme = if (opts.custom_theme) |ct| blk: {
            custom_storage = themeFromCustom(ct);
            break :blk &custom_storage;
        } else blk: {
            const th_name = sliceFromC(opts.theme, opts.theme_len);
            if (th_name.len == 0) break :blk null;
            break :blk limn.theme.byName(th_name) orelse return .{ .ptr = null, .len = 0 };
        };

        const wrapper: limn.render.HtmlWrapper = switch (opts.wrapper) {
            0 => .pre,
            1 => .code,
            2 => .none,
            else => return .{ .ptr = null, .len = 0 },
        };

        lang = sliceFromC(opts.lang, opts.lang_len);
        html_opts = .{
            .theme = th,
            .classes = opts.classes,
            .class_prefix = sliceFromC(opts.class_prefix, opts.class_prefix_len),
            .wrapper = wrapper,
            .line_numbers = opts.line_numbers,
        };
    }
    const r = limn.render.HtmlRenderer.init(html_opts);
    var out: std.ArrayList(u8) = .empty;
    defer out.deinit(c_alloc);
    r.appendHighlight(c_alloc, &out, limn.lang.all(), sliceFromC(src, src_len), lang) catch {
        return .{ .ptr = null, .len = 0 };
    };
    return finishCString(&out);
}

export fn limn_render_ansi(
    src: ?[*]const u8,
    src_len: usize,
    lang: ?[*]const u8,
    lang_len: usize,
    theme: ?[*]const u8,
    theme_len: usize,
) callconv(.c) LimnString {
    const th = resolveRequiredTheme(theme, theme_len) orelse return .{ .ptr = null, .len = 0 };
    const r = limn.render.AnsiRenderer.init(.{ .theme = th });
    var out: std.ArrayList(u8) = .empty;
    defer out.deinit(c_alloc);
    r.appendHighlight(c_alloc, &out, limn.lang.all(), sliceFromC(src, src_len), sliceFromC(lang, lang_len)) catch {
        return .{ .ptr = null, .len = 0 };
    };
    return finishCString(&out);
}

export fn limn_render_ansi_custom(
    src: ?[*]const u8,
    src_len: usize,
    lang: ?[*]const u8,
    lang_len: usize,
    theme_ptr: ?*const LimnCustomTheme,
) callconv(.c) LimnString {
    const custom = theme_ptr orelse return .{ .ptr = null, .len = 0 };
    const th = themeFromCustom(custom);
    const r = limn.render.AnsiRenderer.init(.{ .theme = &th });
    var out: std.ArrayList(u8) = .empty;
    defer out.deinit(c_alloc);
    r.appendHighlight(c_alloc, &out, limn.lang.all(), sliceFromC(src, src_len), sliceFromC(lang, lang_len)) catch {
        return .{ .ptr = null, .len = 0 };
    };
    return finishCString(&out);
}

export fn limn_render_css(
    theme: ?[*]const u8,
    theme_len: usize,
    class_prefix: ?[*]const u8,
    class_prefix_len: usize,
) callconv(.c) LimnString {
    const th = resolveRequiredTheme(theme, theme_len) orelse return .{ .ptr = null, .len = 0 };
    var out: std.ArrayList(u8) = .empty;
    defer out.deinit(c_alloc);
    limn.render.appendCss(c_alloc, &out, th, sliceFromC(class_prefix, class_prefix_len)) catch {
        return .{ .ptr = null, .len = 0 };
    };
    return finishCString(&out);
}

export fn limn_render_css_vars(
    theme: ?[*]const u8,
    theme_len: usize,
    class_prefix: ?[*]const u8,
    class_prefix_len: usize,
) callconv(.c) LimnString {
    const th = resolveRequiredTheme(theme, theme_len) orelse return .{ .ptr = null, .len = 0 };
    var out: std.ArrayList(u8) = .empty;
    defer out.deinit(c_alloc);
    limn.render.appendCssVars(c_alloc, &out, th, sliceFromC(class_prefix, class_prefix_len)) catch {
        return .{ .ptr = null, .len = 0 };
    };
    return finishCString(&out);
}

export fn limn_render_css_var_rules(
    class_prefix: ?[*]const u8,
    class_prefix_len: usize,
) callconv(.c) LimnString {
    var out: std.ArrayList(u8) = .empty;
    defer out.deinit(c_alloc);
    limn.render.appendCssVarRules(c_alloc, &out, sliceFromC(class_prefix, class_prefix_len)) catch {
        return .{ .ptr = null, .len = 0 };
    };
    return finishCString(&out);
}

export fn limn_string_free(str: LimnString) callconv(.c) void {
    if (str.ptr) |ptr| {
        c_alloc.free(ptr[0 .. str.len + 1]);
    }
}
