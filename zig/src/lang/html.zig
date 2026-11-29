const std = @import("std");
const cursor = @import("../cursor.zig");
const engine = @import("../engine.zig");

const Emitter = engine.Emitter;
const Grammar = engine.Grammar;

const MarkupConfig = struct {
    html_mode: bool = false,
    xml_mode: bool = false,
    mustache_js: bool = false,
    brace_expr_js: bool = false,
    svelte_blocks: bool = false,
    frontmatter: bool = false,
    directives: bool = false,
};

const MarkupCache = struct {
    js: ??*const Grammar = null,
    ts: ??*const Grammar = null,
    css: ??*const Grammar = null,
    scss: ??*const Grammar = null,

    fn cached(slot: *??*const Grammar, e: *Emitter, name: []const u8) ?*const Grammar {
        if (slot.*) |g| return g;
        const g = e.lookup(name);
        slot.* = g;
        return g;
    }

    fn lookup(self: *MarkupCache, e: *Emitter, name: []const u8) ?*const Grammar {
        if (std.mem.eql(u8, name, "js")) return cached(&self.js, e, "js");
        if (std.mem.eql(u8, name, "ts")) return cached(&self.ts, e, "ts");
        if (std.mem.eql(u8, name, "css")) return cached(&self.css, e, "css");
        if (std.mem.eql(u8, name, "scss")) return cached(&self.scss, e, "scss");
        return e.lookup(name);
    }
};

fn findClosingTagFold(src: []const u8, start: usize, close_prefix: []const u8) ?usize {
    if (src.len <= close_prefix.len) return null;
    const limit = src.len - close_prefix.len;
    var i = start;
    while (i < limit) {
        const idx = std.mem.indexOfScalarPos(u8, src[0..limit], i, '<') orelse return null;
        if (src[idx + 1] == '/' and std.ascii.startsWithIgnoreCase(src[idx..], close_prefix)) {
            const c = src[idx + close_prefix.len];
            if (c == '>' or c == ' ' or c == '\t' or c == '\n') return idx;
        }
        i = idx + 1;
    }
    return null;
}

inline fn isMarkupNameStart(c: u8) bool {
    return (c >= 'a' and c <= 'z') or (c >= 'A' and c <= 'Z') or c == '_';
}

inline fn isMarkupNameCont(c: u8) bool {
    return isMarkupNameStart(c) or (c >= '0' and c <= '9') or c == '-' or c == ':' or c == '.';
}

inline fn isAttrStop(c: u8) bool {
    return c == ' ' or c == '\t' or c == '\n' or c == '\r' or c == '=' or c == '>' or c == '/' or c == '{';
}

fn isDirectiveAttr(name: []const u8) bool {
    if (std.mem.startsWith(u8, name, "v-") or std.mem.startsWith(u8, name, "on:") or std.mem.startsWith(u8, name, "bind:") or
        std.mem.startsWith(u8, name, "use:") or std.mem.startsWith(u8, name, "class:") or std.mem.startsWith(u8, name, "client:") or
        std.mem.startsWith(u8, name, "set:") or std.mem.startsWith(u8, name, "is:"))
    {
        return true;
    }
    return switch (name[0]) {
        ':', '@', '#' => true,
        else => false,
    };
}

fn scanHtmlTag(src: []const u8, pos: usize, comptime cfg: MarkupConfig, cache: *MarkupCache, e: *Emitter) usize {
    const n = src.len;
    if (pos + 1 >= n) return pos + 1;

    var cur = cursor.Cursor.init(src, pos);
    const is_close = src[pos + 1] == '/';
    if (is_close) {
        if (pos + 2 >= n or !isMarkupNameStart(src[pos + 2])) return pos + 1;
        e.emit(pos, pos + 2, .punctuation);
        cur.pos += 2;
    } else {
        if (!isMarkupNameStart(src[pos + 1])) return pos + 1;
        e.emit(pos, pos + 1, .punctuation);
        cur.pos += 1;
    }

    const tag_start = cur.pos;
    while (cur.pos < n and isMarkupNameCont(src[cur.pos])) cur.pos += 1;
    const tag_name = src[tag_start..cur.pos];
    if (tag_name[0] >= 'A' and tag_name[0] <= 'Z') {
        e.emit(tag_start, cur.pos, .type);
    } else {
        e.emit(tag_start, cur.pos, .keyword);
    }

    var lang_attr: []const u8 = "";
    var self_closing = false;

    while (cur.pos < n) {
        cur.skipWhitespace();
        if (cur.eof()) return cur.pos;

        if (cur.hasPrefix("/>")) {
            e.emit(cur.pos, cur.pos + 2, .punctuation);
            cur.pos += 2;
            self_closing = true;
            break;
        }
        if (cur.peek() == '>') {
            e.emit(cur.pos, cur.pos + 1, .punctuation);
            cur.pos += 1;
            break;
        }
        if (cfg.brace_expr_js and cur.peek() == '{') {
            const open_pos = cur.pos;
            e.emit(open_pos, open_pos + 1, .punctuation);
            cur.pos += 1;
            const closed = cur.scanBalanced('{', '}', true);
            const expr_end = if (closed) cur.pos - 1 else cur.pos;
            e.embed(src, open_pos + 1, expr_end, cache.lookup(e, "js"), .plain);
            if (closed) e.emit(expr_end, cur.pos, .punctuation);
            continue;
        }

        const attr_start = cur.pos;
        while (cur.pos < n and !isAttrStop(src[cur.pos])) cur.pos += 1;
        if (cur.pos == attr_start) {
            cur.pos += 1;
            continue;
        }
        const attr_name = src[attr_start..cur.pos];
        if (cfg.directives and isDirectiveAttr(attr_name)) {
            e.emit(attr_start, cur.pos, .keyword);
        } else {
            e.emit(attr_start, cur.pos, .property);
        }

        cur.skipWhitespace();
        if (cur.peek() != '=') continue;
        e.emit(cur.pos, cur.pos + 1, .operator);
        cur.pos += 1;
        cur.skipWhitespace();

        const p = cur.peek();
        if (p == '"' or p == '\'') {
            const vs = cur.pos;
            cur.scanQuoted(p, false, false);
            e.emit(vs, cur.pos, .string);
            if (std.ascii.eqlIgnoreCase(attr_name, "lang") and cur.pos - vs >= 2) {
                lang_attr = std.mem.trim(u8, src[vs + 1 .. cur.pos - 1], " \t");
            }
        } else if (p == '{') {
            if (cfg.brace_expr_js or cfg.directives) {
                const open_pos = cur.pos;
                e.emit(open_pos, open_pos + 1, .punctuation);
                cur.pos += 1;
                const closed = cur.scanBalanced('{', '}', true);
                const expr_end = if (closed) cur.pos - 1 else cur.pos;
                e.embed(src, open_pos + 1, expr_end, cache.lookup(e, "js"), .plain);
                if (closed) e.emit(expr_end, cur.pos, .punctuation);
            }
        } else {
            const vs = cur.pos;
            while (cur.pos < n and src[cur.pos] != ' ' and src[cur.pos] != '\t' and src[cur.pos] != '\n' and src[cur.pos] != '>') {
                cur.pos += 1;
            }
            if (cur.pos > vs) e.emit(vs, cur.pos, .string);
        }
    }

    if (cfg.html_mode and !is_close and !self_closing) {
        var close_tag: []const u8 = "";
        var sub_lang: []const u8 = "";
        if (std.ascii.eqlIgnoreCase(tag_name, "script")) {
            close_tag = "</script";
            if (std.ascii.eqlIgnoreCase(lang_attr, "ts") or std.ascii.eqlIgnoreCase(lang_attr, "typescript")) {
                sub_lang = "ts";
            } else {
                sub_lang = "js";
            }
        } else if (std.ascii.eqlIgnoreCase(tag_name, "style")) {
            close_tag = "</style";
            if (std.ascii.eqlIgnoreCase(lang_attr, "scss") or std.ascii.eqlIgnoreCase(lang_attr, "sass") or std.ascii.eqlIgnoreCase(lang_attr, "less")) {
                sub_lang = "scss";
            } else {
                sub_lang = "css";
            }
        }
        if (close_tag.len > 0) {
            const sub = cache.lookup(e, sub_lang);
            const body_start = cur.pos;
            if (findClosingTagFold(src, body_start, close_tag)) |close_start| {
                if (close_start >= body_start) {
                    e.embed(src, body_start, close_start, sub, .plain);
                    return close_start;
                }
            }
            e.embed(src, body_start, n, sub, .plain);
            return n;
        }
    }

    return cur.pos;
}

fn scanMarkup(comptime cfg: MarkupConfig, src: []const u8, e: *Emitter) void {
    const n = src.len;
    var i: usize = 0;
    var cache: MarkupCache = .{};

    if (cfg.frontmatter and std.mem.startsWith(u8, src, "---") and (n == 3 or src[3] == '\n' or src[3] == '\r')) {
        e.emit(0, 3, .section);
        var body_start: usize = 3;
        if (body_start < n and src[body_start] == '\r') body_start += 1;
        if (body_start < n and src[body_start] == '\n') body_start += 1;
        const ts = cache.lookup(e, "ts");
        if (std.mem.indexOfPos(u8, src, body_start, "\n---")) |close_idx| {
            const body_end = close_idx + 1;
            e.embed(src, body_start, body_end, ts, .plain);
            e.emit(body_end, body_end + 3, .section);
            i = body_end + 3;
        } else {
            e.embed(src, body_start, n, ts, .plain);
            return;
        }
    }

    while (i < n and !e.stopped()) {
        const ch = src[i];
        if (cfg.mustache_js and ch == '{' and i + 1 < n and src[i + 1] == '{') {
            e.emit(i, i + 2, .punctuation);
            const expr_start = i + 2;
            const js_g = cache.lookup(e, "js");
            if (std.mem.indexOfPos(u8, src, expr_start, "}}")) |expr_end| {
                e.embed(src, expr_start, expr_end, js_g, .plain);
                e.emit(expr_end, expr_end + 2, .punctuation);
                i = expr_end + 2;
                continue;
            }
            const expr_end = std.mem.indexOfPos(u8, src, expr_start, "</") orelse n;
            e.embed(src, expr_start, expr_end, js_g, .plain);
            i = expr_end;
            continue;
        } else if (cfg.brace_expr_js and ch == '{') {
            var cur = cursor.Cursor.init(src, i + 1);
            const closed = cur.scanBalanced('{', '}', true);
            const expr_end = if (closed) cur.pos - 1 else cur.pos;
            const js_g = cache.lookup(e, "js");
            if (cfg.svelte_blocks and i + 1 < expr_end and (src[i + 1] == '#' or src[i + 1] == ':' or src[i + 1] == '/' or src[i + 1] == '@')) {
                e.emit(i, i + 1, .punctuation);
                const kw_start = i + 1;
                var kw_end = kw_start + 1;
                while (kw_end < expr_end and cursor.isIdentCont(src[kw_end])) kw_end += 1;
                e.emit(kw_start, kw_end, .keyword);
                e.embed(src, kw_end, expr_end, js_g, .plain);
                if (closed) e.emit(expr_end, cur.pos, .punctuation);
            } else {
                e.emit(i, i + 1, .punctuation);
                e.embed(src, i + 1, expr_end, js_g, .plain);
                if (closed) e.emit(expr_end, cur.pos, .punctuation);
            }
            i = cur.pos;
        } else if (ch == '&') {
            var end = i + 1;
            const max_end = @min(n, i + 12);
            while (end < max_end and (cursor.isIdentCont(src[end]) or src[end] == '#')) end += 1;
            if (end > i + 1 and end < n and src[end] == ';') {
                e.emit(i, end + 1, .escape);
                i = end + 1;
            } else {
                i += 1;
            }
        } else if (ch == '<') {
            if (std.mem.startsWith(u8, src[i..], "<!--")) {
                const end = if (std.mem.indexOfPos(u8, src, i + 4, "-->")) |idx| idx + 3 else n;
                cursor.emitCommentWithTodo(src, i, end, e);
                i = end;
                continue;
            }
            if (cfg.xml_mode and std.mem.startsWith(u8, src[i..], "<![CDATA[")) {
                e.emit(i, i + 9, .keyword);
                if (std.mem.indexOfPos(u8, src, i + 9, "]]>")) |idx| {
                    e.emit(idx, idx + 3, .keyword);
                    i = idx + 3;
                } else {
                    i = n;
                }
                continue;
            }
            if (std.mem.startsWith(u8, src[i..], "<!") or std.mem.startsWith(u8, src[i..], "<?")) {
                var end = i + 2;
                while (end < n and src[end] != '>') end += 1;
                if (end < n) end += 1;
                e.emit(i, end, .section);
                i = end;
                continue;
            }
            i = scanHtmlTag(src, i, cfg, &cache, e);
        } else {
            i += 1;
            if (!cfg.mustache_js and !cfg.brace_expr_js) {
                while (i < n and src[i] != '<' and src[i] != '&') i += 1;
            } else {
                while (i < n and src[i] != '<' and src[i] != '&' and src[i] != '{') i += 1;
            }
        }
    }
}

fn makeMarkupGrammar(
    comptime name: []const u8,
    comptime cfg: MarkupConfig,
    comptime aliases: []const []const u8,
) Grammar {
    const Scanner = struct {
        fn scan(src: []const u8, e: *Emitter) void {
            scanMarkup(cfg, src, e);
        }
    };
    return Grammar.init(name, &Scanner.scan, aliases);
}

const html_grammar: Grammar = makeMarkupGrammar("html", .{ .html_mode = true }, &.{"htm"});
const xml_grammar: Grammar = makeMarkupGrammar("xml", .{ .xml_mode = true }, &.{ "svg", "plist" });
const vue_grammar: Grammar = makeMarkupGrammar("vue", .{ .html_mode = true, .mustache_js = true, .directives = true }, &.{});
const svelte_grammar: Grammar = makeMarkupGrammar("svelte", .{ .html_mode = true, .brace_expr_js = true, .svelte_blocks = true, .directives = true }, &.{});
const astro_grammar: Grammar = makeMarkupGrammar("astro", .{ .html_mode = true, .brace_expr_js = true, .frontmatter = true, .directives = true }, &.{});

/// Returns the HTML grammar.
pub fn html() *const Grammar {
    return &html_grammar;
}

/// Returns the XML / SVG grammar.
pub fn xml() *const Grammar {
    return &xml_grammar;
}

/// Returns the Vue Single File Component grammar.
pub fn vue() *const Grammar {
    return &vue_grammar;
}

/// Returns the Svelte component grammar.
pub fn svelte() *const Grammar {
    return &svelte_grammar;
}

/// Returns the Astro component grammar.
pub fn astro() *const Grammar {
    return &astro_grammar;
}
