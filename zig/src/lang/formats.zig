const std = @import("std");
const cursor = @import("../cursor.zig");
const engine = @import("../engine.zig");
const shared = @import("shared.zig");
const specs_gen = @import("specs_gen.zig");
const wordtable = @import("../wordtable.zig");

const Emitter = engine.Emitter;
const Grammar = engine.Grammar;
const WordTable = wordtable.WordTable;

const log_units = [_][]const u8{ "ms", "us", "ns", "kb", "mb", "gb", "s", "m", "h" };

const log_words: WordTable = WordTable.initComptime(true, &.{
    .{ .kind = .err, .words = specs_gen.log_errors },
    .{ .kind = .constant, .words = specs_gen.log_consts },
    .{ .kind = .inserted, .words = specs_gen.log_inserts },
    .{ .kind = .comment, .words = specs_gen.log_comments },
});

fn scanDiff(src: []const u8, e: *Emitter) void {
    const n = src.len;
    var pos: usize = 0;
    while (pos < n and !e.stopped()) {
        const end = std.mem.indexOfScalarPos(u8, src, pos, '\n') orelse n;
        const line = src[pos..end];
        if (std.mem.startsWith(u8, line, "diff ") or std.mem.startsWith(u8, line, "index ") or
            std.mem.startsWith(u8, line, "--- ") or std.mem.startsWith(u8, line, "+++ "))
        {
            e.emit(pos, end, .section);
        } else if (std.mem.startsWith(u8, line, "@@ ")) {
            if (std.mem.indexOfPos(u8, line, 3, " @@")) |at_end_prefix| {
                const hunk_end = pos + at_end_prefix + 3;
                e.emit(pos, hunk_end, .keyword);
                if (hunk_end < end) e.emit(hunk_end, end, .comment);
            } else {
                e.emit(pos, end, .keyword);
            }
        } else if (std.mem.startsWith(u8, line, "+")) {
            e.emit(pos, end, .inserted);
        } else if (std.mem.startsWith(u8, line, "-")) {
            e.emit(pos, end, .deleted);
        }
        if (end >= n) break;
        pos = end + 1;
    }
}

fn scanHttp(src: []const u8, e: *Emitter) void {
    const n = src.len;
    var pos: usize = 0;
    var first_line = true;
    while (pos < n and !e.stopped()) {
        const end = std.mem.indexOfScalarPos(u8, src, pos, '\n') orelse n;
        const line = src[pos..end];
        if (std.mem.trimEnd(u8, line, "\r").len == 0 and !first_line) {
            if (end < n and end + 1 < n) {
                const body_start = end + 1;
                const trimmed = std.mem.trim(u8, src[body_start..], " \t\n\r");
                if (std.mem.startsWith(u8, trimmed, "{") or std.mem.startsWith(u8, trimmed, "[")) {
                    e.embed(src, body_start, n, e.lookup("json"), .plain);
                } else if (std.mem.startsWith(u8, trimmed, "<!DOCTYPE") or std.mem.startsWith(u8, trimmed, "<html")) {
                    e.embed(src, body_start, n, e.lookup("html"), .plain);
                } else if (std.mem.startsWith(u8, trimmed, "<")) {
                    e.embed(src, body_start, n, e.lookup("xml"), .plain);
                }
            }
            return;
        }
        if (first_line) {
            first_line = false;
            if (std.mem.indexOfScalar(u8, line, ' ')) |sp| {
                if (sp > 0) {
                    e.emit(pos, pos + sp, .keyword);
                    const rest = pos + sp + 1;
                    if (std.mem.indexOfScalarPos(u8, src[0..end], rest, ' ')) |sp2_abs| {
                        if (sp2_abs > rest) {
                            e.emit(rest, sp2_abs, .string);
                            e.emit(sp2_abs + 1, end, .constant);
                        }
                    } else if (rest < end) {
                        e.emit(rest, end, .string);
                    }
                }
            }
        } else if (std.mem.indexOfScalar(u8, line, ':')) |colon| {
            if (colon > 0) {
                e.emit(pos, pos + colon, .property);
                e.emit(pos + colon, pos + colon + 1, .operator);
                var v = pos + colon + 1;
                while (v < end and (src[v] == ' ' or src[v] == '\t')) v += 1;
                if (v < end) e.emit(v, end, .string);
            }
        }
        if (end >= n) break;
        pos = end + 1;
    }
}

fn skipUTF8Char(src: []const u8, pos: usize) usize {
    var end = pos + 1;
    while (end < src.len and (src[end] & 0xc0) == 0x80) end += 1;
    return end;
}

fn scanDelimitedEnd(src: []const u8, start: usize, open: u8, close: u8) ?usize {
    var j = start + 1;
    while (j < src.len and src[j] != close and src[j] != '\n' and src[j] != open) j += 1;
    if (j > start + 1 and j < src.len and src[j] == close) return j + 1;
    return null;
}

fn regexEscapeEnd(src: []const u8, i: usize) usize {
    const n = src.len;
    switch (src[i + 1]) {
        'p', 'P' => {
            if (i + 2 < n and src[i + 2] == '{') {
                if (scanDelimitedEnd(src, i + 2, '{', '}')) |end| return end;
            }
        },
        'k' => {
            if (i + 2 < n and src[i + 2] == '<') {
                if (scanDelimitedEnd(src, i + 2, '<', '>')) |end| return end;
            }
        },
        'u' => {
            if (i + 2 < n and src[i + 2] == '{') {
                var j = i + 3;
                while (j < n and cursor.isHexDigit(src[j])) j += 1;
                if (j > i + 3 and j < n and src[j] == '}') return j + 1;
            }
            if (i + 5 < n and cursor.isHexDigit(src[i + 2]) and cursor.isHexDigit(src[i + 3]) and
                cursor.isHexDigit(src[i + 4]) and cursor.isHexDigit(src[i + 5]))
            {
                return i + 6;
            }
        },
        'x' => {
            if (i + 3 < n and cursor.isHexDigit(src[i + 2]) and cursor.isHexDigit(src[i + 3])) {
                return i + 4;
            }
        },
        'c' => {
            if (i + 2 < n and std.ascii.isAlphabetic(src[i + 2])) return i + 3;
        },
        else => {},
    }
    return skipUTF8Char(src, i + 1);
}

fn scanRegexGroupIntro(src: []const u8, i: usize, e: *Emitter) usize {
    const n = src.len;
    if (i >= n or src[i] != '?') return i;
    if (i + 2 < n and src[i + 1] == '<' and (src[i + 2] == '=' or src[i + 2] == '!')) {
        e.emit(i, i + 3, .operator);
        return i + 3;
    }
    const name_start: ?usize = if (i + 1 < n and src[i + 1] == '<')
        i + 2
    else if (i + 2 < n and src[i + 1] == 'P' and src[i + 2] == '<')
        i + 3
    else
        null;
    if (name_start) |ns| {
        if (ns < n and cursor.isIdentStart(src[ns])) {
            var name_end = ns + 1;
            while (name_end < n and cursor.isIdentCont(src[name_end])) name_end += 1;
            if (name_end < n and src[name_end] == '>') {
                e.emit(i, ns, .operator);
                e.emit(ns, name_end, .variable);
                e.emit(name_end, name_end + 1, .operator);
                return name_end + 1;
            }
        }
    }
    if (i + 1 < n and (src[i + 1] == ':' or src[i + 1] == '=' or src[i + 1] == '!' or src[i + 1] == '>')) {
        e.emit(i, i + 2, .operator);
        return i + 2;
    }
    var j = i + 1;
    while (j < n and (std.ascii.isAlphabetic(src[j]) or src[j] == '-')) j += 1;
    if (j > i + 1 and j < n and (src[j] == ':' or src[j] == ')')) {
        e.emit(i, i + 1, .operator);
        e.emit(i + 1, j, .keyword);
        if (src[j] == ':') {
            e.emit(j, j + 1, .operator);
            return j + 1;
        }
        return j;
    }
    return i;
}

fn scanRegex(src: []const u8, e: *Emitter) void {
    const n = src.len;
    var i: usize = 0;
    while (i < n and !e.stopped()) {
        switch (src[i]) {
            '\\' => {
                if (i + 1 < n) {
                    const end = regexEscapeEnd(src, i);
                    e.emit(i, end, .escape);
                    i = end;
                } else {
                    i += 1;
                }
            },
            '[' => {
                const s = i;
                i += 1;
                if (i < n and src[i] == '^') i += 1;
                if (i < n and src[i] == ']') i += 1;
                while (i < n and src[i] != ']') {
                    if (src[i] == '\\' and i + 1 < n) {
                        i = skipUTF8Char(src, i + 1);
                        continue;
                    }
                    i += 1;
                }
                if (i < n and src[i] == ']') i += 1;
                e.emit(s, i, .type);
            },
            '(' => {
                e.emit(i, i + 1, .punctuation);
                i = scanRegexGroupIntro(src, i + 1, e);
            },
            ')', '|' => {
                e.emit(i, i + 1, .punctuation);
                i += 1;
            },
            '*', '+', '?', '^', '$' => {
                e.emit(i, i + 1, .operator);
                i += 1;
            },
            '{' => {
                const s = i;
                i += 1;
                var has_digit = false;
                while (i < n and (cursor.isDigit(src[i]) or src[i] == ',')) {
                    if (cursor.isDigit(src[i])) has_digit = true;
                    i += 1;
                }
                if (has_digit and i < n and src[i] == '}') {
                    e.emit(s, i + 1, .operator);
                    i += 1;
                }
            },
            else => i += 1,
        }
    }
}

pub fn trySlashRegex(
    src: []const u8,
    pos: usize,
    allow_double_slash: bool,
    flags: []const u8,
    e: *Emitter,
) usize {
    const n = src.len;
    var i = pos + 1;
    if (i >= n or src[i] == '\n') return 0;
    if (!allow_double_slash and (src[i] == '/' or src[i] == '*')) return 0;
    var in_class = false;
    while (i < n) {
        const ch = src[i];
        if (ch == '\n') return 0;
        if (ch == '\\') {
            if (i + 1 >= n) return 0;
            i = skipUTF8Char(src, i + 1);
            continue;
        }
        if (ch == '[') {
            in_class = true;
            i += 1;
            continue;
        }
        if (ch == ']') {
            in_class = false;
            i += 1;
            continue;
        }
        if (ch == '/' and !in_class) {
            const close_slash = i;
            var end = close_slash + 1;
            while (end < n and std.mem.indexOfScalar(u8, flags, src[end]) != null) end += 1;
            e.emit(pos, pos + 1, .punctuation);
            if (close_slash > pos + 1) {
                e.embed(src, pos + 1, close_slash, e.lookup("regex") orelse regex(), .string);
            }
            e.emit(close_slash, close_slash + 1, .punctuation);
            if (end > close_slash + 1) {
                e.emit(close_slash + 1, end, .keyword);
            }
            return end;
        }
        i += 1;
    }
    return 0;
}

fn scanPlain(_: []const u8, _: *Emitter) void {}

const diff_grammar: Grammar = Grammar.init("diff", &scanDiff, &.{"patch"});
const http_grammar: Grammar = Grammar.init("http", &scanHttp, &.{});
const regex_grammar: Grammar = Grammar.init("regex", &scanRegex, &.{"regexp"});
const plain_grammar: Grammar = Grammar.init("plain", &scanPlain, &.{ "text", "txt" });

/// Returns the unified diff / patch grammar.
pub fn diff() *const Grammar {
    return &diff_grammar;
}

/// Returns the HTTP request/response grammar (with JSON/XML/HTML body embedding).
pub fn http() *const Grammar {
    return &http_grammar;
}

/// Returns the regular expression grammar.
pub fn regex() *const Grammar {
    return &regex_grammar;
}

/// Returns the plain-text fallback grammar.
pub fn plain() *const Grammar {
    return &plain_grammar;
}

inline fn isTwoDigits(src: []const u8, pos: usize) bool {
    return pos + 2 <= src.len and cursor.isDigit(src[pos]) and cursor.isDigit(src[pos + 1]);
}

fn matchLogTime(src: []const u8, pos: usize) usize {
    if (pos + 8 > src.len or !isTwoDigits(src, pos) or src[pos + 2] != ':' or
        !isTwoDigits(src, pos + 3) or src[pos + 5] != ':' or !isTwoDigits(src, pos + 6))
    {
        return 0;
    }
    var end = pos + 8;
    if (end < src.len and (cursor.isDigit(src[end]) or src[end] == ':')) return 0;
    if (end + 1 < src.len and src[end] == '.' and cursor.isDigit(src[end + 1])) {
        end += 2;
        while (end < src.len and cursor.isDigit(src[end])) end += 1;
    }
    return end;
}

fn matchLogTimestamp(src: []const u8, pos: usize) usize {
    if (pos > 0 and cursor.isDigit(src[pos - 1])) return 0;
    const n = src.len;
    if (pos + 10 <= n and
        isTwoDigits(src, pos) and isTwoDigits(src, pos + 2) and src[pos + 4] == '-' and
        isTwoDigits(src, pos + 5) and src[pos + 7] == '-' and isTwoDigits(src, pos + 8) and
        (pos + 10 == n or (src[pos + 10] != '-' and !cursor.isDigit(src[pos + 10]))))
    {
        var end = pos + 10;
        if (end + 9 <= n and (src[end] == 'T' or src[end] == ' ')) {
            const t_end = matchLogTime(src, end + 1);
            if (t_end > 0) {
                end = t_end;
                if (end < n and src[end] == 'Z') {
                    end += 1;
                } else if (end + 6 <= n and (src[end] == '+' or src[end] == '-') and
                    isTwoDigits(src, end + 1) and src[end + 3] == ':' and isTwoDigits(src, end + 4))
                {
                    end += 6;
                }
            }
        }
        return end;
    }
    return matchLogTime(src, pos);
}

inline fn isLogIdentCont(c: u8) bool {
    return cursor.isIdentCont(c) or c == '.' or c == '-';
}

inline fn isLogUrlStop(c: u8) bool {
    return c == ' ' or c == '\t' or c == '\n' or c == '\r' or c == '"' or c == '\'' or c == '<' or c == '>' or c == ')' or c == ']' or c == '}' or c == ',';
}

fn scanLog(src: []const u8, e: *Emitter) void {
    const n = src.len;
    var i: usize = 0;
    while (i < n and !e.stopped()) {
        const ch = src[i];
        if (ch == 'h' and (std.mem.startsWith(u8, src[i..], "http://") or std.mem.startsWith(u8, src[i..], "https://"))) {
            var end = i;
            while (end < n and !isLogUrlStop(src[end])) end += 1;
            e.emit(i, end, .string);
            i = end;
        } else if (ch == '"' or ch == '\'') {
            i = shared.scanStringDelim(src, i, i + 1, src[i .. i + 1], false, false, true, e);
        } else if (cursor.isDigit(ch)) {
            const ts_end = matchLogTimestamp(src, i);
            if (ts_end > 0) {
                e.emit(i, ts_end, .comment);
                i = ts_end;
                continue;
            }
            if (i + 1 < n and (src[i + 1] == 'x' or src[i + 1] == 'X')) {
                const end = cursor.scanNumber(src, i);
                e.emit(i, end, .number);
                i = end;
                continue;
            }
            var end = i + 1;
            while (end < n and (cursor.isDigit(src[end]) or src[end] == '.' or src[end] == ':')) end += 1;
            while (end > i and (src[end - 1] == '.' or src[end - 1] == ':')) end -= 1;
            if (end < n and src[end] == '%') {
                end += 1;
            } else {
                for (log_units) |u| {
                    if (std.mem.startsWith(u8, src[end..], u) and (end + u.len >= n or !cursor.isIdentCont(src[end + u.len]))) {
                        end += u.len;
                        break;
                    }
                }
            }
            e.emit(i, end, .number);
            i = end;
        } else if (cursor.isIdentStart(ch)) {
            var end = i + 1;
            while (end < n and isLogIdentCont(src[end])) end += 1;
            if (end >= n or src[end] != '=') {
                while (end > i + 1 and (src[end - 1] == '.' or src[end - 1] == '-')) end -= 1;
            }
            if (end < n and src[end] == '=') {
                e.emit(i, end, .property);
            } else {
                const kind = log_words.lookup(src[i..end]);
                if (kind != .plain) e.emit(i, end, kind);
            }
            i = end;
        } else if (ch == '[' or ch == ']' or ch == '(' or ch == ')' or ch == '{' or ch == '}' or ch == ',' or ch == ';' or ch == ':') {
            e.emit(i, i + 1, .punctuation);
            i += 1;
        } else if (ch == '=' or ch == '-' or ch == '>') {
            e.emit(i, i + 1, .operator);
            i += 1;
        } else {
            i += 1;
        }
    }
}

const log_grammar: Grammar = Grammar.init("log", &scanLog, &.{"logs"});

/// Returns the structured/plain log grammar.
pub fn log() *const Grammar {
    return &log_grammar;
}
