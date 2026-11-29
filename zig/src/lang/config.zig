const std = @import("std");
const cursor = @import("../cursor.zig");
const engine = @import("../engine.zig");
const shared = @import("shared.zig");

const Emitter = engine.Emitter;
const Grammar = engine.Grammar;

fn scanToml(src: []const u8, e: *Emitter) void {
    const n = src.len;
    var i: usize = 0;
    var line_start = true;
    var expect_val = false;
    var stack: [32]u8 = undefined;
    var sp: usize = 0;

    while (i < n and !e.stopped()) {
        const ch = src[i];
        if (ch == '\n') {
            line_start = true;
            if (sp == 0) expect_val = false;
            i += 1;
        } else if (ch == ' ' or ch == '\t' or ch == '\r') {
            i += 1;
        } else if (ch == '#') {
            const end = std.mem.indexOfScalarPos(u8, src, i + 1, '\n') orelse n;
            cursor.emitCommentWithTodo(src, i, end, e);
            i = end;
        } else if (sp == 0 and line_start and !expect_val and ch == '[') {
            var end = i + 1;
            while (end < n and src[end] != '\n' and src[end] != '#') end += 1;
            while (end > i and (src[end - 1] == ' ' or src[end - 1] == '\t')) end -= 1;
            e.emit(i, end, .section);
            i = end;
            line_start = false;
        } else if (ch == '[') {
            e.emit(i, i + 1, .punctuation);
            if (sp < stack.len) {
                stack[sp] = '[';
                sp += 1;
            }
            expect_val = true;
            line_start = false;
            i += 1;
        } else if (ch == '{') {
            e.emit(i, i + 1, .punctuation);
            if (sp < stack.len) {
                stack[sp] = '{';
                sp += 1;
            }
            expect_val = false;
            line_start = false;
            i += 1;
        } else if (ch == ']' or ch == '}') {
            e.emit(i, i + 1, .punctuation);
            if (sp > 0) sp -= 1;
            expect_val = sp > 0 and stack[sp - 1] == '[';
            line_start = false;
            i += 1;
        } else if (ch == ',') {
            e.emit(i, i + 1, .punctuation);
            expect_val = sp > 0 and stack[sp - 1] == '[';
            line_start = false;
            i += 1;
        } else if (ch == '"' or ch == '\'') {
            const raw = ch == '\'';
            const triple = i + 2 < n and src[i + 1] == ch and src[i + 2] == ch;
            const start = i;
            if (triple) {
                i += 3;
                const close_seq = src[start .. start + 3];
                if (std.mem.indexOfPos(u8, src, i, close_seq)) |idx| {
                    i = idx + 3;
                } else {
                    i = n;
                }
            } else {
                var cur = cursor.Cursor.init(src, i);
                cur.scanQuoted(ch, false, raw);
                i = cur.pos;
            }
            e.emit(start, i, if (expect_val) .string else .property);
            line_start = false;
        } else if (ch == '=') {
            e.emit(i, i + 1, .operator);
            i += 1;
            expect_val = true;
            line_start = false;
        } else if (ch == '.') {
            e.emit(i, i + 1, .punctuation);
            i += 1;
            line_start = false;
        } else if (expect_val and cursor.isDigit(ch)) {
            const s = i;
            while (i < n and (cursor.isDigit(src[i]) or src[i] == '.' or src[i] == '_' or src[i] == '-' or
                src[i] == ':' or src[i] == 'T' or src[i] == 'Z' or src[i] == '+' or src[i] == 'x' or
                src[i] == 'o' or src[i] == 'b' or (src[i] >= 'a' and src[i] <= 'f') or (src[i] >= 'A' and src[i] <= 'F')))
            {
                i += 1;
            }
            e.emit(s, i, .number);
            line_start = false;
        } else if (expect_val and (ch == '+' or ch == '-') and i + 1 < n and cursor.isDigit(src[i + 1])) {
            const s = i;
            i += 1;
            while (i < n and (cursor.isDigit(src[i]) or src[i] == '.' or src[i] == '_' or src[i] == 'e' or src[i] == 'E')) i += 1;
            e.emit(s, i, .number);
            line_start = false;
        } else if (cursor.isIdentStart(ch) or (!expect_val and cursor.isDigit(ch))) {
            const s = i;
            i += 1;
            while (i < n and (cursor.isIdentCont(src[i]) or src[i] == '-')) i += 1;
            const w = src[s..i];
            if (!expect_val) {
                e.emit(s, i, .property);
            } else if (std.mem.eql(u8, w, "true") or std.mem.eql(u8, w, "false")) {
                e.emit(s, i, .constant);
            } else if (std.mem.eql(u8, w, "inf") or std.mem.eql(u8, w, "nan")) {
                e.emit(s, i, .number);
            }
            line_start = false;
        } else {
            i += 1;
            line_start = false;
        }
    }
}

fn scanIni(src: []const u8, e: *Emitter) void {
    const n = src.len;
    var pos: usize = 0;
    while (pos < n and !e.stopped()) {
        const nl = std.mem.indexOfScalarPos(u8, src, pos, '\n');
        const end = nl orelse n;
        var i = pos;
        while (i < end and (src[i] == ' ' or src[i] == '\t')) i += 1;
        if (i < end) {
            if (src[i] == '#' or src[i] == ';') {
                cursor.emitCommentWithTodo(src, i, end, e);
            } else if (src[i] == '[') {
                e.emit(i, end, .section);
            } else if (std.mem.indexOfAny(u8, src[i..end], "=:")) |eq_rel| {
                if (eq_rel > 0) {
                    const sep = i + eq_rel;
                    var key_end = sep;
                    while (key_end > i and (src[key_end - 1] == ' ' or src[key_end - 1] == '\t')) key_end -= 1;
                    e.emit(i, key_end, .property);
                    e.emit(sep, sep + 1, .operator);
                    var val = sep + 1;
                    while (val < end and (src[val] == ' ' or src[val] == '\t')) val += 1;
                    if (val < end) {
                        if (src[val] == '"' or src[val] == '\'') {
                            e.emit(val, end, .string);
                        } else {
                            const w = std.mem.trim(u8, src[val..end], " \t\n\r");
                            if (std.mem.eql(u8, w, "true") or std.mem.eql(u8, w, "false") or
                                std.mem.eql(u8, w, "yes") or std.mem.eql(u8, w, "no") or
                                std.mem.eql(u8, w, "on") or std.mem.eql(u8, w, "off"))
                            {
                                e.emit(val, val + w.len, .constant);
                            } else if (shared.looksLikeNumber(w)) {
                                e.emit(val, val + w.len, .number);
                            } else {
                                e.emit(val, end, .string);
                            }
                        }
                    }
                }
            }
        }
        if (nl == null) break;
        pos = end + 1;
    }
}

const cmake_keywords = std.StaticStringMap(void).initComptime(.{
    .{ "add_compile_definitions", {} },
    .{ "add_compile_options", {} },
    .{ "add_custom_command", {} },
    .{ "add_custom_target", {} },
    .{ "add_definitions", {} },
    .{ "add_dependencies", {} },
    .{ "add_executable", {} },
    .{ "add_library", {} },
    .{ "add_link_options", {} },
    .{ "add_subdirectory", {} },
    .{ "add_test", {} },
    .{ "block", {} },
    .{ "break", {} },
    .{ "cmake_minimum_required", {} },
    .{ "cmake_policy", {} },
    .{ "configure_file", {} },
    .{ "continue", {} },
    .{ "else", {} },
    .{ "elseif", {} },
    .{ "endblock", {} },
    .{ "endforeach", {} },
    .{ "endfunction", {} },
    .{ "endif", {} },
    .{ "endmacro", {} },
    .{ "endwhile", {} },
    .{ "execute_process", {} },
    .{ "fetchcontent_declare", {} },
    .{ "fetchcontent_makeavailable", {} },
    .{ "file", {} },
    .{ "find_library", {} },
    .{ "find_package", {} },
    .{ "find_path", {} },
    .{ "find_program", {} },
    .{ "foreach", {} },
    .{ "function", {} },
    .{ "get_property", {} },
    .{ "if", {} },
    .{ "include", {} },
    .{ "include_directories", {} },
    .{ "install", {} },
    .{ "list", {} },
    .{ "macro", {} },
    .{ "mark_as_advanced", {} },
    .{ "math", {} },
    .{ "message", {} },
    .{ "option", {} },
    .{ "project", {} },
    .{ "return", {} },
    .{ "set", {} },
    .{ "set_property", {} },
    .{ "set_target_properties", {} },
    .{ "string", {} },
    .{ "target_compile_definitions", {} },
    .{ "target_compile_features", {} },
    .{ "target_compile_options", {} },
    .{ "target_include_directories", {} },
    .{ "target_link_directories", {} },
    .{ "target_link_libraries", {} },
    .{ "target_link_options", {} },
    .{ "target_sources", {} },
    .{ "unset", {} },
    .{ "while", {} },
});

const cmake_constants = std.StaticStringMap(void).initComptime(.{
    .{ "ON", {} },
    .{ "OFF", {} },
    .{ "TRUE", {} },
    .{ "FALSE", {} },
    .{ "YES", {} },
    .{ "NO", {} },
    .{ "NOTFOUND", {} },
    .{ "PUBLIC", {} },
    .{ "PRIVATE", {} },
    .{ "INTERFACE", {} },
    .{ "STATIC", {} },
    .{ "SHARED", {} },
    .{ "MODULE", {} },
    .{ "OBJECT", {} },
    .{ "IMPORTED", {} },
    .{ "REQUIRED", {} },
    .{ "QUIET", {} },
    .{ "CONFIG", {} },
});

const nginx_keywords = std.StaticStringMap(void).initComptime(.{
    .{ "access_log", {} },
    .{ "add_header", {} },
    .{ "alias", {} },
    .{ "auth_basic", {} },
    .{ "autoindex", {} },
    .{ "client_max_body_size", {} },
    .{ "default_type", {} },
    .{ "deny", {} },
    .{ "error_log", {} },
    .{ "error_page", {} },
    .{ "events", {} },
    .{ "expires", {} },
    .{ "fastcgi_pass", {} },
    .{ "fastcgi_param", {} },
    .{ "gzip", {} },
    .{ "gzip_types", {} },
    .{ "http", {} },
    .{ "if", {} },
    .{ "include", {} },
    .{ "index", {} },
    .{ "keepalive_timeout", {} },
    .{ "limit_req", {} },
    .{ "limit_req_zone", {} },
    .{ "listen", {} },
    .{ "location", {} },
    .{ "log_format", {} },
    .{ "map", {} },
    .{ "pid", {} },
    .{ "proxy_buffering", {} },
    .{ "proxy_cache", {} },
    .{ "proxy_http_version", {} },
    .{ "proxy_pass", {} },
    .{ "proxy_read_timeout", {} },
    .{ "proxy_redirect", {} },
    .{ "proxy_set_header", {} },
    .{ "return", {} },
    .{ "rewrite", {} },
    .{ "root", {} },
    .{ "sendfile", {} },
    .{ "server", {} },
    .{ "server_name", {} },
    .{ "set", {} },
    .{ "ssl_certificate", {} },
    .{ "ssl_certificate_key", {} },
    .{ "ssl_ciphers", {} },
    .{ "ssl_protocols", {} },
    .{ "tcp_nodelay", {} },
    .{ "tcp_nopush", {} },
    .{ "try_files", {} },
    .{ "types", {} },
    .{ "upstream", {} },
    .{ "user", {} },
    .{ "worker_connections", {} },
    .{ "worker_processes", {} },
});

const nginx_constants = std.StaticStringMap(void).initComptime(.{
    .{ "on", {} },
    .{ "off", {} },
    .{ "permanent", {} },
    .{ "redirect", {} },
    .{ "last", {} },
    .{ "break", {} },
});

fn isCmakeKeyword(w: []const u8) bool {
    if (w.len > 32) return false;
    var buf: [32]u8 = undefined;
    for (w, 0..) |c, idx| {
        buf[idx] = std.ascii.toLower(c);
    }
    return cmake_keywords.has(buf[0..w.len]);
}

fn scanDollarBraceVar(src: []const u8, start: usize, e: *Emitter) usize {
    var i = start;
    const n = src.len;
    if (i + 1 < n and src[i + 1] == '{') {
        var cur = cursor.Cursor.init(src, i + 2);
        _ = cur.scanBalanced('{', '}', false);
        e.emit(i, cur.pos, .variable);
        return cur.pos;
    }
    if (i + 1 < n and cursor.isIdentStart(src[i + 1])) {
        i += 2;
        while (i < n and cursor.isIdentCont(src[i])) i += 1;
        e.emit(start, i, .variable);
        return i;
    }
    return i + 1;
}

fn isCmakeDelim(c: u8) bool {
    return c == ' ' or c == '\t' or c == '\r' or c == '\n' or
        c == '(' or c == ')' or c == '{' or c == '}' or c == '[' or c == ']' or
        c == ';' or c == '#' or c == '"' or c == '$';
}

fn scanCmake(src: []const u8, e: *Emitter) void {
    const n = src.len;
    var i: usize = 0;
    var paren_depth: usize = 0;

    while (i < n and !e.stopped()) {
        const ch = src[i];
        switch (ch) {
            ' ', '\t', '\r', '\n' => i += 1,
            '#' => {
                const end = std.mem.indexOfScalarPos(u8, src, i + 1, '\n') orelse n;
                cursor.emitCommentWithTodo(src, i, end, e);
                i = end;
            },
            '"' => i = shared.scanQuotedEscaped(src, i, '"', true, e),
            '(' => {
                e.emit(i, i + 1, .punctuation);
                paren_depth += 1;
                i += 1;
            },
            ')' => {
                e.emit(i, i + 1, .punctuation);
                if (paren_depth > 0) paren_depth -= 1;
                i += 1;
            },
            '{', '}', '[', ']', ';' => {
                e.emit(i, i + 1, .punctuation);
                i += 1;
            },
            '$' => {
                if (std.mem.startsWith(u8, src[i..], "$ENV{")) {
                    var cur = cursor.Cursor.init(src, i + 5);
                    _ = cur.scanBalanced('{', '}', false);
                    e.emit(i, cur.pos, .variable);
                    i = cur.pos;
                } else if (std.mem.startsWith(u8, src[i..], "$CACHE{")) {
                    var cur = cursor.Cursor.init(src, i + 7);
                    _ = cur.scanBalanced('{', '}', false);
                    e.emit(i, cur.pos, .variable);
                    i = cur.pos;
                } else {
                    i = scanDollarBraceVar(src, i, e);
                }
            },
            else => {
                const s = i;
                while (i < n and !isCmakeDelim(src[i])) i += 1;
                const w = src[s..i];
                if (paren_depth == 0) {
                    if (isCmakeKeyword(w)) {
                        e.emit(s, i, .keyword);
                    } else {
                        var k = i;
                        while (k < n and (src[k] == ' ' or src[k] == '\t')) k += 1;
                        if (k < n and src[k] == '(') {
                            e.emit(s, i, .func);
                        }
                    }
                } else if (cmake_constants.has(w)) {
                    e.emit(s, i, .constant);
                } else if (shared.looksLikeNumber(w)) {
                    e.emit(s, i, .number);
                }
            },
        }
    }
}

fn isNginxDelim(c: u8) bool {
    return c == ' ' or c == '\t' or c == '\r' or c == '\n' or
        c == ';' or c == '{' or c == '}' or c == '(' or c == ')' or
        c == '"' or c == '\'' or c == '$' or c == '#';
}

fn scanNginx(src: []const u8, e: *Emitter) void {
    const n = src.len;
    var i: usize = 0;
    var dir_pos = true;

    while (i < n and !e.stopped()) {
        const ch = src[i];
        switch (ch) {
            ' ', '\t', '\r', '\n' => i += 1,
            '#' => {
                const end = std.mem.indexOfScalarPos(u8, src, i + 1, '\n') orelse n;
                cursor.emitCommentWithTodo(src, i, end, e);
                i = end;
            },
            ';', '{', '}' => {
                e.emit(i, i + 1, .punctuation);
                dir_pos = true;
                i += 1;
            },
            '(', ')' => {
                e.emit(i, i + 1, .punctuation);
                dir_pos = false;
                i += 1;
            },
            '"', '\'' => {
                i = shared.scanQuotedEscaped(src, i, ch, false, e);
                dir_pos = false;
            },
            '$' => {
                i = scanDollarBraceVar(src, i, e);
                dir_pos = false;
            },
            '~' => {
                const end = if (i + 1 < n and src[i + 1] == '*') i + 2 else i + 1;
                e.emit(i, end, .operator);
                dir_pos = false;
                i = end;
            },
            '^' => {
                if (i + 1 < n and src[i + 1] == '~') {
                    e.emit(i, i + 2, .operator);
                    dir_pos = false;
                    i += 2;
                } else {
                    while (i < n and !isNginxDelim(src[i])) i += 1;
                    dir_pos = false;
                }
            },
            '=' => {
                e.emit(i, i + 1, .operator);
                dir_pos = false;
                i += 1;
            },
            else => {
                const s = i;
                while (i < n and !isNginxDelim(src[i])) i += 1;
                const w = src[s..i];
                if (dir_pos) {
                    if (nginx_keywords.has(w)) {
                        e.emit(s, i, .keyword);
                    }
                    dir_pos = false;
                } else if (nginx_constants.has(w)) {
                    e.emit(s, i, .constant);
                } else if (shared.looksLikeNumber(w)) {
                    e.emit(s, i, .number);
                }
            },
        }
    }
}

const toml_grammar = Grammar.init("toml", &scanToml, &.{});
const ini_grammar = Grammar.init("ini", &scanIni, &.{ "conf", "cfg", "properties", "dotenv", "env" });
const cmake_grammar = Grammar.init("cmake", &scanCmake, &.{});
const nginx_grammar = Grammar.init("nginx", &scanNginx, &.{"nginxconf"});

pub fn toml() *const Grammar {
    return &toml_grammar;
}
pub fn ini() *const Grammar {
    return &ini_grammar;
}
pub fn cmake() *const Grammar {
    return &cmake_grammar;
}
pub fn nginx() *const Grammar {
    return &nginx_grammar;
}
