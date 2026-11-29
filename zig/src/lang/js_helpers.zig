const std = @import("std");
const cursor = @import("../cursor.zig");
const engine = @import("../engine.zig");

const Emitter = engine.Emitter;
const Grammar = engine.Grammar;

pub fn isJSControlFlowWithParen(w: []const u8) bool {
    const words = [_][]const u8{ "if", "for", "while", "switch", "catch", "with", "return", "throw", "typeof", "await", "yield", "new", "super", "import", "case" };
    for (words) |item| {
        if (std.mem.eql(u8, w, item)) return true;
    }
    return false;
}

pub fn canJSKeywordPrecedeRegex(w: []const u8) bool {
    return !(std.mem.eql(u8, w, "this") or std.mem.eql(u8, w, "super") or std.mem.eql(u8, w, "debugger"));
}

pub fn hasJSCallParen(src: []const u8, pos_in: usize) bool {
    var pos = pos_in;
    while (pos < src.len and (src[pos] == ' ' or src[pos] == '\t')) pos += 1;
    if (pos + 1 < src.len and src[pos] == '?' and src[pos + 1] == '.') {
        pos += 2;
        while (pos < src.len and (src[pos] == ' ' or src[pos] == '\t')) pos += 1;
    }
    return pos < src.len and src[pos] == '(';
}

pub fn hasJSPropColon(src: []const u8, pos_in: usize) bool {
    var pos = pos_in;
    while (pos < src.len and (src[pos] == ' ' or src[pos] == '\t')) pos += 1;
    if (pos + 1 < src.len and src[pos] == '?' and src[pos + 1] == ':') return true;
    return pos < src.len and src[pos] == ':' and (pos + 1 >= src.len or src[pos + 1] != ':');
}

fn skipJSNonCode(src: []const u8, pos_in: usize, limit: usize) usize {
    var pos = pos_in;
    const ch = src[pos];
    switch (ch) {
        '"', '\'', '`' => {
            pos += 1;
            while (pos < limit) {
                if (src[pos] == '\\') {
                    pos += 2;
                    continue;
                }
                if (src[pos] == ch) return pos + 1;
                if (src[pos] == '\n' and ch != '`') return pos;
                pos += 1;
            }
            return limit;
        },
        '/' => {
            if (pos + 1 >= limit) return pos;
            if (src[pos + 1] == '/') {
                pos += 2;
                while (pos < limit and src[pos] != '\n') pos += 1;
                return pos;
            }
            if (src[pos + 1] == '*') {
                pos += 2;
                while (pos + 1 < limit and (src[pos] != '*' or src[pos + 1] != '/')) pos += 1;
                return if (pos + 1 < limit) pos + 2 else limit;
            }
        },
        else => {},
    }
    return pos;
}

pub fn isJSFuncRHS(src: []const u8, pos_in: usize) bool {
    const limit = @min(src.len, pos_in + 256);
    var pos = pos_in;
    while (pos < limit and (src[pos] == ' ' or src[pos] == '\t')) pos += 1;
    if (pos + 1 >= limit or src[pos] != '=' or src[pos + 1] == '=' or src[pos + 1] == '>') return false;
    pos += 1;
    while (pos < limit and (src[pos] == ' ' or src[pos] == '\t')) pos += 1;
    if (pos + 6 <= limit and std.mem.eql(u8, src[pos .. pos + 5], "async") and (src[pos + 5] == ' ' or src[pos + 5] == '\t')) {
        pos += 5;
        while (pos < limit and (src[pos] == ' ' or src[pos] == '\t')) pos += 1;
    }
    if (pos + 8 <= limit and std.mem.eql(u8, src[pos .. pos + 8], "function") and (pos + 8 == src.len or (!cursor.isIdentCont(src[pos + 8]) and src[pos + 8] != '$'))) {
        return true;
    }
    if (pos < limit and src[pos] == '<') {
        pos += 1;
        var depth: usize = 1;
        while (pos < limit and depth > 0) {
            const next = skipJSNonCode(src, pos, limit);
            if (next != pos) {
                pos = next;
                continue;
            }
            switch (src[pos]) {
                '\n', ';', '{' => return false,
                '<' => depth += 1,
                '>' => {
                    if (src[pos - 1] != '=') depth -= 1;
                },
                else => {},
            }
            pos += 1;
        }
        if (depth != 0) return false;
        while (pos < limit and (src[pos] == ' ' or src[pos] == '\t')) pos += 1;
    }
    if (pos < limit and src[pos] == '(') {
        pos += 1;
        var depth: usize = 1;
        while (pos < limit and depth > 0) {
            const next = skipJSNonCode(src, pos, limit);
            if (next != pos) {
                pos = next;
                continue;
            }
            switch (src[pos]) {
                ';' => return false,
                '(' => depth += 1,
                ')' => depth -= 1,
                else => {},
            }
            pos += 1;
        }
        if (depth != 0) return false;
        while (pos < limit and (src[pos] == ' ' or src[pos] == '\t')) pos += 1;
        if (pos + 1 < limit and src[pos] == '=' and src[pos + 1] == '>') return true;
        if (pos < limit and src[pos] == ':') {
            pos += 1;
            var ret_depth: usize = 0;
            while (pos < limit) {
                const next = skipJSNonCode(src, pos, limit);
                if (next != pos) {
                    pos = next;
                    continue;
                }
                switch (src[pos]) {
                    '\n', ';' => return false,
                    ',', ')' => {
                        if (ret_depth == 0) return false;
                        if (src[pos] == ')') ret_depth -= 1;
                    },
                    '(', '[', '{', '<' => ret_depth += 1,
                    ']', '}' => {
                        if (ret_depth > 0) ret_depth -= 1;
                    },
                    '>' => {
                        if (ret_depth > 0 and src[pos - 1] != '=') ret_depth -= 1;
                    },
                    '=' => {
                        if (pos + 1 < limit and src[pos + 1] == '>') return true;
                    },
                    else => {},
                }
                pos += 1;
            }
        }
        return false;
    }
    if (pos < limit and (cursor.isIdentStart(src[pos]) or src[pos] == '$')) {
        pos += 1;
        while (pos < limit and (cursor.isIdentCont(src[pos]) or src[pos] == '$')) pos += 1;
        while (pos < limit and (src[pos] == ' ' or src[pos] == '\t')) pos += 1;
        return pos + 1 < limit and src[pos] == '=' and src[pos + 1] == '>';
    }
    return false;
}

pub fn tryJSXTag(src: []const u8, pos: usize, expr_lang: *const Grammar, e: *Emitter) usize {
    const n = src.len;
    if (pos + 1 >= n) return 0;
    const next = src[pos + 1];
    if (next != '>' and next != '/' and !cursor.isIdentStart(next) and next != '$') return 0;
    var cur = cursor.Cursor.init(src, pos);
    if (cur.hasPrefix("<>")) {
        e.emit(pos, pos + 2, .punctuation);
        return pos + 2;
    }
    if (cur.hasPrefix("</>")) {
        e.emit(pos, pos + 3, .punctuation);
        return pos + 3;
    }
    const is_close = next == '/';
    const open_end = if (is_close) pos + 2 else pos + 1;
    const name_start = open_end;
    var name_end = name_start;
    while (name_end < n and (cursor.isIdentCont(src[name_end]) or src[name_end] == '.' or src[name_end] == '-')) name_end += 1;
    if (name_end == name_start) return 0;
    e.emit(pos, open_end, .punctuation);
    if (src[name_start] >= 'A' and src[name_start] <= 'Z') {
        e.emit(name_start, name_end, .type);
    } else {
        e.emit(name_start, name_end, .variable);
    }
    cur.pos = name_end;
    if (is_close) {
        cur.skipWhitespace();
        if (cur.peek() == '>') {
            e.emit(cur.pos, cur.pos + 1, .punctuation);
            return cur.pos + 1;
        }
        return cur.pos;
    }

    while (cur.pos < n) {
        cur.skipWhitespace();
        if (cur.eof()) return cur.pos;
        if (cur.hasPrefix("/>")) {
            e.emit(cur.pos, cur.pos + 2, .punctuation);
            return cur.pos + 2;
        }
        if (cur.peek() == '>') {
            e.emit(cur.pos, cur.pos + 1, .punctuation);
            return cur.pos + 1;
        }
        if (cur.peek() == '{') {
            const open_pos = cur.pos;
            e.emit(open_pos, open_pos + 1, .punctuation);
            cur.pos += 1;
            const closed = cur.scanBalanced('{', '}', true);
            const expr_end = if (closed) cur.pos - 1 else cur.pos;
            e.embed(src, open_pos + 1, expr_end, expr_lang, .plain);
            if (closed) e.emit(expr_end, cur.pos, .punctuation);
            continue;
        }
        const attr_start = cur.pos;
        while (cur.pos < n and (cursor.isIdentCont(src[cur.pos]) or src[cur.pos] == '-' or src[cur.pos] == ':')) cur.pos += 1;
        if (cur.pos == attr_start) {
            cur.pos += 1;
            continue;
        }
        e.emit(attr_start, cur.pos, .property);
        cur.skipWhitespace();
        if (cur.peek() != '=') continue;
        e.emit(cur.pos, cur.pos + 1, .operator);
        cur.pos += 1;
        cur.skipWhitespace();
        switch (cur.peek()) {
            '"', '\'' => {
                const q = cur.peek();
                const vs = cur.pos;
                cur.scanQuoted(q, false, false);
                e.emit(vs, cur.pos, .string);
            },
            '{' => {
                const open_pos = cur.pos;
                e.emit(open_pos, open_pos + 1, .punctuation);
                cur.pos += 1;
                const closed = cur.scanBalanced('{', '}', true);
                const expr_end = if (closed) cur.pos - 1 else cur.pos;
                e.embed(src, open_pos + 1, expr_end, expr_lang, .plain);
                if (closed) e.emit(expr_end, cur.pos, .punctuation);
            },
            else => {},
        }
    }
    return cur.pos;
}
