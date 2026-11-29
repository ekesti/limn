const std = @import("std");
const cursor = @import("../cursor.zig");
const engine = @import("../engine.zig");
const shared = @import("shared.zig");
const wordtable = @import("../wordtable.zig");

const Emitter = engine.Emitter;
const Grammar = engine.Grammar;
const WordTable = wordtable.WordTable;

const bash_words: WordTable = WordTable.initComptime(false, &.{
    .{ .kind = .keyword, .words = "case coproc do done elif else esac exit export fi for function if in local readonly return select set then time until while" },
    .{ .kind = .func, .words = "alias awk basename cat cd chmod chown cp curl cut dirname echo env eval exec find grep head jq kill ls mkdir mv printf ps pwd rm sed sleep sort source tail tar tee test touch tr xargs" },
    .{ .kind = .constant, .words = "true false" },
});

const docker_instrs: WordTable = WordTable.initComptime(true, &.{
    .{ .kind = .keyword, .words = "add arg cmd copy entrypoint env expose from healthcheck label maintainer onbuild run shell stopsignal user volume workdir as" },
});

const make_dirs: WordTable = WordTable.initComptime(false, &.{
    .{ .kind = .keyword, .words = "define endef else endif export ifdef ifeq ifndef ifneq include override sinclude unexport vpath" },
});

fn scanBashDollar(src: []const u8, pos: usize, e: *Emitter) usize {
    const n = src.len;
    if (pos + 1 >= n) return pos + 1;
    switch (src[pos + 1]) {
        '{' => {
            var cur = cursor.Cursor.init(src, pos + 2);
            _ = cur.scanBalanced('{', '}', false);
            e.emit(pos, cur.pos, .variable);
            return cur.pos;
        },
        '(' => {
            e.emit(pos, pos + 2, .punctuation);
            var cur = cursor.Cursor.init(src, pos + 2);
            const closed = cur.scanBalanced('(', ')', true);
            const expr_end = if (closed) cur.pos - 1 else cur.pos;
            e.embed(src, pos + 2, expr_end, bash(), .plain);
            if (closed) e.emit(expr_end, cur.pos, .punctuation);
            return cur.pos;
        },
        else => {
            var end = pos + 1;
            const c = src[end];
            if (c == '?' or c == '#' or c == '@' or c == '*' or c == '$' or c == '!' or cursor.isDigit(c)) {
                end += 1;
            } else {
                while (end < n and cursor.isIdentCont(src[end])) end += 1;
            }
            if (end > pos + 1) {
                e.emit(pos, end, .variable);
                return end;
            }
            return pos + 1;
        },
    }
}

fn scanBashDoubleString(src: []const u8, start: usize, e: *Emitter) usize {
    const n = src.len;
    var i = start + 1;
    var seg = start;
    while (i < n) {
        const ch = src[i];
        if (ch == '"') {
            i += 1;
            e.emit(seg, i, .string);
            return i;
        }
        if (ch == '\\' and i + 1 < n) {
            if (i > seg) e.emit(seg, i, .string);
            e.emit(i, i + 2, .escape);
            i += 2;
            seg = i;
            continue;
        }
        if (ch == '$' and i + 1 < n) {
            if (i > seg) e.emit(seg, i, .string);
            i = scanBashDollar(src, i, e);
            seg = i;
            continue;
        }
        i += 1;
    }
    e.emit(seg, n, .string);
    return n;
}

fn scanBash(src: []const u8, e: *Emitter) void {
    const n = src.len;
    var i: usize = 0;
    while (i < n and !e.stopped()) {
        const ch = src[i];
        if (ch == ' ' or ch == '\t' or ch == '\n' or ch == '\r') {
            i += 1;
        } else if (ch == '#' and (i == 0 or src[i - 1] == ' ' or src[i - 1] == '\t' or src[i - 1] == '\n' or src[i - 1] == ';')) {
            i = shared.emitCommentEol(src, i, e);
        } else if (ch == '\'') {
            var cur = cursor.Cursor.init(src, i);
            cur.scanQuoted('\'', true, true);
            e.emit(i, cur.pos, .string);
            i = cur.pos;
        } else if (ch == '"') {
            i = scanBashDoubleString(src, i, e);
        } else if (ch == '$' and i + 1 < n and src[i + 1] == '\'') {
            var cur = cursor.Cursor.init(src, i + 1);
            cur.scanQuoted('\'', true, false);
            e.emit(i, cur.pos, .string);
            i = cur.pos;
        } else if (ch == '$') {
            i = scanBashDollar(src, i, e);
        } else if (ch == '-' and i + 1 < n and (cursor.isIdentStart(src[i + 1]) or src[i + 1] == '-')) {
            if (i == 0 or src[i - 1] == ' ' or src[i - 1] == '\t') {
                const s = i;
                i += 1;
                while (i < n and shared.isHyphenIdentCont(src[i])) i += 1;
                e.emit(s, i, .property);
                continue;
            }
            e.emit(i, i + 1, .operator);
            i += 1;
        } else if (ch == '|' or ch == '&' or ch == '>' or ch == '<' or ch == '=' or ch == '!') {
            const s = i;
            i += 1;
            while (i < n and (src[i] == '|' or src[i] == '&' or src[i] == '>' or src[i] == '<' or src[i] == '=')) i += 1;
            e.emit(s, i, .operator);
        } else if (ch == '(' or ch == ')' or ch == '{' or ch == '}' or ch == '[' or ch == ']' or ch == ';') {
            e.emit(i, i + 1, .punctuation);
            i += 1;
        } else if (cursor.isDigit(ch) and (i == 0 or src[i - 1] == ' ' or src[i - 1] == '\t' or src[i - 1] == '=')) {
            const s = i;
            while (i < n and cursor.isDigit(src[i])) i += 1;
            if (i == n or !cursor.isIdentCont(src[i])) {
                e.emit(s, i, .number);
            }
        } else if (cursor.isIdentStart(ch)) {
            const s = i;
            i += 1;
            while (i < n and shared.isHyphenIdentCont(src[i])) i += 1;
            if (i < n and src[i] == '=') {
                e.emit(s, i, .variable);
            } else {
                const kind = bash_words.lookup(src[s..i]);
                if (kind != .plain) e.emit(s, i, kind);
            }
        } else {
            i += 1;
        }
    }
}

fn scanDocker(src: []const u8, e: *Emitter) void {
    const n = src.len;
    var pos: usize = 0;
    while (pos < n and !e.stopped()) {
        var end = std.mem.indexOfScalarPos(u8, src, pos, '\n') orelse n;
        while (end < n and end > pos and src[end - 1] == '\\') {
            end = std.mem.indexOfScalarPos(u8, src, end + 1, '\n') orelse {
                end = n;
                break;
            };
        }

        var i = pos;
        while (i < end and (src[i] == ' ' or src[i] == '\t')) i += 1;
        if (i < end) {
            if (src[i] == '#') {
                cursor.emitCommentWithTodo(src, i, end, e);
            } else {
                const ws = i;
                while (i < end and cursor.isIdentCont(src[i])) i += 1;
                if (docker_instrs.lookup(src[ws..i]) == .keyword) {
                    e.emit(ws, i, .keyword);
                    while (i < end and (src[i] == ' ' or src[i] == '\t')) i += 1;
                    if (i < end) e.embed(src, i, end, bash(), .plain);
                }
            }
        }

        if (end >= n) break;
        pos = end + 1;
    }
}

fn scanMake(src: []const u8, e: *Emitter) void {
    const n = src.len;
    var pos: usize = 0;
    while (pos < n and !e.stopped()) {
        const end = std.mem.indexOfScalarPos(u8, src, pos, '\n') orelse n;
        if (pos < end) {
            if (src[pos] == '\t') {
                e.embed(src, pos + 1, end, bash(), .plain);
            } else {
                var i = pos;
                while (i < end and src[i] == ' ') i += 1;
                if (i < end and src[i] == '#') {
                    cursor.emitCommentWithTodo(src, i, end, e);
                } else if (i < end) {
                    var ws = i;
                    while (ws < end and (cursor.isIdentCont(src[ws]) or src[ws] == '.' or src[ws] == '-')) ws += 1;
                    const w = src[i..ws];
                    if (make_dirs.lookup(w) == .keyword or std.mem.eql(u8, w, ".PHONY")) {
                        e.emit(i, ws, .keyword);
                    } else if (std.mem.indexOfScalarPos(u8, src[0..end], i, ':')) |colon_abs| {
                        const colon = colon_abs - i;
                        if (colon > 0 and (colon_abs + 1 >= end or src[colon_abs + 1] != '=')) {
                            e.emit(i, colon_abs, .section);
                            e.emit(colon_abs, colon_abs + 1, .punctuation);
                            ws = colon_abs + 1;
                        } else {
                            ws = i;
                        }
                    } else {
                        ws = i;
                    }

                    var k = ws;
                    while (k < end) {
                        if (src[k] == '#') {
                            cursor.emitCommentWithTodo(src, k, end, e);
                            break;
                        }
                        if (src[k] == '$' and k + 1 < end and (src[k + 1] == '(' or src[k + 1] == '{')) {
                            const open = src[k + 1];
                            const close: u8 = if (open == '{') '}' else ')';
                            var cur = cursor.Cursor.init(src[0..end], k + 2);
                            _ = cur.scanBalanced(open, close, false);
                            e.emit(k, cur.pos, .variable);
                            k = cur.pos;
                            continue;
                        }
                        k += 1;
                    }
                }
            }
        }
        if (end >= n) break;
        pos = end + 1;
    }
}

const bash_grammar: Grammar = Grammar.init("bash", &scanBash, &.{ "sh", "shell", "zsh", "fish", "console" });
const docker_grammar: Grammar = Grammar.init("docker", &scanDocker, &.{"dockerfile"});
const make_grammar: Grammar = Grammar.init("make", &scanMake, &.{ "makefile", "mk" });

/// Returns the Bash / Shell grammar.
pub fn bash() *const Grammar {
    return &bash_grammar;
}

/// Returns the Dockerfile grammar.
pub fn docker() *const Grammar {
    return &docker_grammar;
}

/// Returns the Makefile grammar.
pub fn make() *const Grammar {
    return &make_grammar;
}
