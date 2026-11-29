const std = @import("std");
const cursor = @import("../cursor.zig");
const engine = @import("../engine.zig");
const shared = @import("shared.zig");
const wordtable = @import("../wordtable.zig");

const Emitter = engine.Emitter;
const Grammar = engine.Grammar;
const WordTable = wordtable.WordTable;

const mermaid_arrows = [_][]const u8{
    "-.->", "<-->", "-->>", "o--o", "x--x",
    "-->",  "==>",  "---",  "->>",  "--x",
    "-x",   "--o",  "-o",   ":::",  "->",
};

const typst_units = [_][]const u8{ "pt", "mm", "cm", "in", "em", "fr", "deg", "rad" };

const tex_words: WordTable = WordTable.initComptime(false, &.{
    .{ .kind = .section, .words = "part chapter section subsection subsubsection paragraph subparagraph title" },
    .{ .kind = .keyword, .words = "documentclass documentstyle usepackage begin end newcommand renewcommand providecommand def let input include if else fi item label ref eqref pageref cite footnote caption author date maketitle" },
});

const typst_words: WordTable = WordTable.initComptime(false, &.{
    .{ .kind = .keyword, .words = "let set show import include if else for in while break continue return and or not as context" },
    .{ .kind = .constant, .words = "true false none auto" },
});

const mermaid_header_words: WordTable = WordTable.initComptime(false, &.{
    .{ .kind = .section, .words = "graph flowchart sequenceDiagram classDiagram stateDiagram stateDiagram-v2 erDiagram gantt pie gitGraph journey mindmap timeline quadrantChart xychart-beta block-beta sankey-beta C4Context C4Container C4Component" },
});

const mermaid_keywords: WordTable = WordTable.initComptime(false, &.{
    .{ .kind = .keyword, .words = "subgraph end direction participant actor activate deactivate note loop alt else opt par and critical break rect state class style classDef linkStyle click title section dateFormat axisFormat accTitle accDescr TB TD BT RL LR over left right of as" },
});

fn scanTexDigits(src: []const u8, pos: usize) usize {
    const n = src.len;
    var i = pos;
    while (i < n and cursor.isDigit(src[i])) i += 1;
    if (i + 1 < n and src[i] == '.' and cursor.isDigit(src[i + 1])) {
        i += 1;
        while (i < n and cursor.isDigit(src[i])) i += 1;
    }
    return i;
}

fn scanTexMath(src: []const u8, pos: usize, inline_mode: bool, e: *Emitter) usize {
    const n = src.len;
    var i = pos;
    while (i < n and !e.stopped()) {
        const ch = src[i];
        if (inline_mode and (ch == '\n' or ch == '$')) return i;
        if (!inline_mode and ch == '$' and i + 1 < n and src[i + 1] == '$') return i;
        if (ch == '%') {
            i = shared.emitCommentEol(src, i, e);
        } else if (ch == '\\') {
            if (i + 1 < n and shared.isAsciiAlpha(src[i + 1])) {
                var end = i + 2;
                while (end < n and shared.isAsciiAlpha(src[end])) end += 1;
                e.emit(i, end, .func);
                i = end;
            } else if (i + 1 < n) {
                const end = shared.nextRuneEnd(src, i + 1);
                e.emit(i, end, .escape);
                i = end;
            } else {
                i += 1;
            }
        } else if (cursor.isDigit(ch)) {
            const end = scanTexDigits(src, i);
            e.emit(i, end, .number);
            i = end;
        } else if (ch == '{' or ch == '}' or ch == '[' or ch == ']' or ch == '(' or ch == ')') {
            e.emit(i, i + 1, .punctuation);
            i += 1;
        } else if (ch == '^' or ch == '_' or ch == '+' or ch == '-' or ch == '=' or ch == '<' or ch == '>' or ch == '*' or ch == '/' or ch == '&' or ch == '|' or ch == '!') {
            e.emit(i, i + 1, .operator);
            i += 1;
        } else {
            i += 1;
        }
    }
    return i;
}

fn scanTex(src: []const u8, e: *Emitter) void {
    const n = src.len;
    var i: usize = 0;
    while (i < n and !e.stopped()) {
        const ch = src[i];
        if (ch == '%') {
            i = shared.emitCommentEol(src, i, e);
        } else if (ch == '\\') {
            if (i + 1 < n and shared.isAsciiAlpha(src[i + 1])) {
                var end = i + 2;
                while (end < n and shared.isAsciiAlpha(src[end])) end += 1;
                var kind = tex_words.lookup(src[i + 1 .. end]);
                if (kind == .plain) kind = .func;
                e.emit(i, end, kind);
                i = end;
            } else if (i + 1 < n) {
                const end = shared.nextRuneEnd(src, i + 1);
                e.emit(i, end, .escape);
                i = end;
            } else {
                i += 1;
            }
        } else if (ch == '$') {
            if (i + 1 < n and src[i + 1] == '$') {
                e.emit(i, i + 2, .keyword);
                i = scanTexMath(src, i + 2, false, e);
                if (i + 1 < n and src[i] == '$' and src[i + 1] == '$') {
                    e.emit(i, i + 2, .keyword);
                    i += 2;
                }
            } else {
                e.emit(i, i + 1, .keyword);
                i = scanTexMath(src, i + 1, true, e);
                if (i < n and src[i] == '$') {
                    e.emit(i, i + 1, .keyword);
                    i += 1;
                }
            }
        } else if (ch == '{' or ch == '}' or ch == '[' or ch == ']' or ch == '(' or ch == ')') {
            e.emit(i, i + 1, .punctuation);
            i += 1;
        } else if (ch == '&') {
            e.emit(i, i + 1, .operator);
            i += 1;
        } else if (cursor.isDigit(ch) and (i == 0 or !cursor.isIdentCont(src[i - 1]))) {
            const end = scanTexDigits(src, i);
            e.emit(i, end, .number);
            i = end;
        } else {
            i += 1;
        }
    }
}

fn scanTypstMath(src: []const u8, pos: usize, e: *Emitter) usize {
    const n = src.len;
    var i = pos;
    while (i < n and !e.stopped() and src[i] != '$') {
        const ch = src[i];
        if (ch == '/' and i + 1 < n and src[i + 1] == '/') {
            i = shared.emitCommentEol(src, i, e);
        } else if (ch == '"') {
            i = shared.scanQuotedEscaped(src, i, '"', true, e);
        } else if (cursor.isDigit(ch)) {
            const end = cursor.scanNumber(src, i);
            e.emit(i, end, .number);
            i = end;
        } else if (cursor.isIdentStart(ch)) {
            var end = i + 1;
            while (end < n and shared.isHyphenIdentCont(src[end])) end += 1;
            const kind: engine.TokenKind = if (cursor.hasCallParen(src, end)) .func else .variable;
            e.emit(i, end, kind);
            i = end;
        } else if (ch == '^' or ch == '_' or ch == '+' or ch == '-' or ch == '=' or ch == '<' or ch == '>' or ch == '*' or ch == '/' or ch == '&' or ch == '|' or ch == '!') {
            e.emit(i, i + 1, .operator);
            i += 1;
        } else if (ch == '(' or ch == ')' or ch == '[' or ch == ']' or ch == '{' or ch == '}' or ch == ',' or ch == ';') {
            e.emit(i, i + 1, .punctuation);
            i += 1;
        } else {
            i += 1;
        }
    }
    return i;
}

const TypstMode = enum { markup, code };

fn scanTypst(src: []const u8, e: *Emitter) void {
    const n = src.len;
    var i: usize = 0;
    var line_start = true;
    var stack: [32]TypstMode = @splat(.markup);
    var sp: usize = 0;
    var stmt_code = false;
    var after_hash = false;
    while (i < n and !e.stopped()) {
        const ch = src[i];
        if (ch == '\n') {
            line_start = true;
            if (sp == 0) stmt_code = false;
            after_hash = false;
            i += 1;
            continue;
        }
        if (ch == ' ' or ch == '\t' or ch == '\r') {
            after_hash = false;
            i += 1;
            continue;
        }
        if (line_start and ch == '=') {
            var j = i + 1;
            while (j < n and src[j] == '=') j += 1;
            if (j < n and (src[j] == ' ' or src[j] == '\t')) {
                const end = std.mem.indexOfScalarPos(u8, src, j, '\n') orelse n;
                e.emit(i, end, .section);
                i = end;
                line_start = false;
                after_hash = false;
                continue;
            }
        }
        const in_code = stack[sp] == TypstMode.code or (sp == 0 and stmt_code);
        if (ch == '/' and i + 1 < n and src[i + 1] == '/') {
            i = shared.emitCommentEol(src, i, e);
            line_start = false;
            after_hash = false;
        } else if (ch == '/' and i + 1 < n and src[i + 1] == '*') {
            var cur = cursor.Cursor.init(src, i + 2);
            cur.scanNestedComment("/*", "*/");
            cursor.emitCommentWithTodo(src, i, cur.pos, e);
            i = cur.pos;
            line_start = i > 0 and src[i - 1] == '\n';
            after_hash = false;
        } else if (ch == '`' and i + 2 < n and src[i + 1] == '`' and src[i + 2] == '`') {
            var cur = cursor.Cursor.init(src, i + 3);
            _ = cur.scanUntil("```");
            e.emit(i, cur.pos, .string);
            i = cur.pos;
            line_start = i > 0 and src[i - 1] == '\n';
            after_hash = false;
        } else if (ch == '`') {
            var cur = cursor.Cursor.init(src, i + 1);
            _ = cur.scanUntilByte('`');
            e.emit(i, cur.pos, .string);
            i = cur.pos;
            line_start = i > 0 and src[i - 1] == '\n';
            after_hash = false;
        } else if (ch == '"') {
            i = shared.scanQuotedEscaped(src, i, '"', true, e);
            line_start = i > 0 and src[i - 1] == '\n';
            after_hash = false;
        } else if (ch == '$') {
            e.emit(i, i + 1, .keyword);
            i = scanTypstMath(src, i + 1, e);
            if (i < n and src[i] == '$') {
                e.emit(i, i + 1, .keyword);
                i += 1;
            }
            line_start = i > 0 and src[i - 1] == '\n';
            after_hash = false;
        } else if (ch == '@' and i + 1 < n and cursor.isIdentStart(src[i + 1])) {
            var end = i + 2;
            while (end < n and shared.isHyphenIdentCont(src[end])) end += 1;
            e.emit(i, end, .variable);
            i = end;
            line_start = false;
            after_hash = false;
        } else if (ch == '#') {
            if (i + 1 < n and cursor.isIdentStart(src[i + 1])) {
                var end = i + 2;
                while (end < n and shared.isHyphenIdentCont(src[end])) end += 1;
                var kind = typst_words.lookup(src[i + 1 .. end]);
                if (kind == .plain) {
                    kind = .func;
                    after_hash = true;
                } else if (kind == .keyword) {
                    stmt_code = true;
                    after_hash = false;
                } else {
                    after_hash = false;
                }
                e.emit(i, end, kind);
                i = end;
            } else {
                e.emit(i, i + 1, .keyword);
                i += 1;
                after_hash = true;
            }
            line_start = false;
        } else if (ch == '(' or ch == '{') {
            if (in_code or after_hash) {
                e.emit(i, i + 1, .punctuation);
                if (sp + 1 < stack.len) {
                    sp += 1;
                    stack[sp] = TypstMode.code;
                }
            } else if (sp + 1 < stack.len) {
                sp += 1;
                stack[sp] = TypstMode.markup;
            }
            after_hash = false;
            i += 1;
            line_start = false;
        } else if (ch == '[') {
            if (in_code or after_hash) e.emit(i, i + 1, .punctuation);
            if (sp + 1 < stack.len) {
                sp += 1;
                stack[sp] = TypstMode.markup;
            }
            after_hash = false;
            i += 1;
            line_start = false;
        } else if (ch == ')' or ch == '}' or ch == ']') {
            var was_code = false;
            if (sp > 0) {
                was_code = stack[sp] == TypstMode.code;
                sp -= 1;
            }
            if (was_code or stack[sp] == TypstMode.code or (sp == 0 and stmt_code)) {
                e.emit(i, i + 1, .punctuation);
            }
            after_hash = false;
            i += 1;
            line_start = false;
        } else if (ch == ';') {
            if (in_code) e.emit(i, i + 1, .punctuation);
            if (sp == 0) stmt_code = false;
            after_hash = false;
            i += 1;
            line_start = false;
        } else if (cursor.isIdentStart(ch) and (i == 0 or !shared.isHyphenIdentCont(src[i - 1]))) {
            var end = i + 1;
            while (end < n and shared.isHyphenIdentCont(src[end])) end += 1;
            if (in_code) {
                var kind = typst_words.lookup(src[i..end]);
                if (kind == .plain and cursor.hasCallParen(src, end)) kind = .func;
                if (kind != .plain) e.emit(i, end, kind);
            }
            after_hash = false;
            i = end;
            line_start = false;
        } else if (cursor.isDigit(ch) and (i == 0 or !shared.isHyphenIdentCont(src[i - 1]))) {
            var end = cursor.scanNumber(src, i);
            if (end < n and src[end] == '%') {
                end += 1;
            } else {
                for (typst_units) |u| {
                    if (std.mem.startsWith(u8, src[end..], u) and (end + u.len >= n or !shared.isHyphenIdentCont(src[end + u.len]))) {
                        end += u.len;
                        break;
                    }
                }
            }
            if (in_code) e.emit(i, end, .number);
            after_hash = false;
            i = end;
            line_start = false;
        } else if (ch == '.' or ch == ',' or ch == ':') {
            if (in_code) e.emit(i, i + 1, .punctuation);
            after_hash = false;
            i += 1;
            line_start = false;
        } else if (ch == '+' or ch == '-' or ch == '*' or ch == '/' or ch == '=' or ch == '<' or ch == '>' or ch == '!' or ch == '&' or ch == '|') {
            if (in_code) e.emit(i, i + 1, .operator);
            after_hash = false;
            i += 1;
            line_start = false;
        } else {
            after_hash = false;
            i += 1;
            line_start = false;
        }
    }
}

fn matchMermaidArrow(s: []const u8) []const u8 {
    for (mermaid_arrows) |arrow| {
        if (std.mem.startsWith(u8, s, arrow)) return arrow;
    }
    return "";
}

fn scanMermaid(src: []const u8, e: *Emitter) void {
    const n = src.len;
    var i: usize = 0;
    var line_start = true;
    var label_depth: usize = 0;
    while (i < n and !e.stopped()) {
        const ch = src[i];
        if (ch == '\n') {
            line_start = true;
            label_depth = 0;
            i += 1;
            continue;
        }
        if (ch == ' ' or ch == '\t' or ch == '\r') {
            i += 1;
            continue;
        }
        if (ch == '-' or ch == '<' or ch == '=' or ch == 'o' or ch == 'x' or ch == ':') {
            const arrow = matchMermaidArrow(src[i..]);
            if (arrow.len > 0) {
                e.emit(i, i + arrow.len, .operator);
                i += arrow.len;
                line_start = false;
                continue;
            }
        }
        if (ch == '%' and i + 1 < n and src[i + 1] == '%') {
            i = shared.emitCommentEol(src, i, e);
        } else if (ch == '"' or ch == '\'') {
            i = shared.scanQuotedEscaped(src, i, ch, false, e);
        } else if (ch == '|') {
            const line_end = std.mem.indexOfScalarPos(u8, src, i + 1, '\n') orelse n;
            if (std.mem.indexOfScalarPos(u8, src[0..line_end], i + 1, '|')) |close_idx| {
                const end = close_idx + 1;
                e.emit(i, end, .string);
                i = end;
            } else if (i + 1 < line_end) {
                e.emit(i, line_end, .string);
                i = line_end;
            } else {
                i += 1;
            }
        } else if (cursor.isIdentStart(ch)) {
            var end = i + 1;
            while (end < n and shared.isHyphenIdentCont(src[end])) end += 1;
            const w = src[i..end];
            if (line_start and label_depth == 0) {
                const h_kind = mermaid_header_words.lookup(w);
                if (h_kind != .plain) {
                    e.emit(i, end, h_kind);
                    i = end;
                    line_start = false;
                    continue;
                }
            }
            if (label_depth == 0) {
                const kind = mermaid_keywords.lookup(w);
                if (kind != .plain) e.emit(i, end, kind);
            }
            i = end;
        } else if (cursor.isDigit(ch)) {
            const end = cursor.scanNumber(src, i);
            e.emit(i, end, .number);
            i = end;
        } else if (ch == '{' or ch == '(' or ch == '[') {
            e.emit(i, i + 1, .punctuation);
            label_depth += 1;
            i += 1;
        } else if (ch == '}' or ch == ')' or ch == ']') {
            e.emit(i, i + 1, .punctuation);
            if (label_depth > 0) label_depth -= 1;
            i += 1;
        } else if (ch == '.' or ch == ',' or ch == ';' or ch == ':') {
            e.emit(i, i + 1, .punctuation);
            i += 1;
        } else if (ch == '=' or ch == '+' or ch == '-' or ch == '*' or ch == '/' or ch == '<' or ch == '>') {
            e.emit(i, i + 1, .operator);
            i += 1;
        } else {
            i += 1;
        }
        line_start = false;
    }
}

const tex_grammar: Grammar = Grammar.init("tex", &scanTex, &.{"latex"});
const typst_grammar: Grammar = Grammar.init("typst", &scanTypst, &.{"typ"});
const mermaid_grammar: Grammar = Grammar.init("mermaid", &scanMermaid, &.{"mmd"});

/// Returns the TeX / LaTeX grammar.
pub fn tex() *const Grammar {
    return &tex_grammar;
}

/// Returns the Typst markup grammar.
pub fn typst() *const Grammar {
    return &typst_grammar;
}

/// Returns the Mermaid diagram grammar.
pub fn mermaid() *const Grammar {
    return &mermaid_grammar;
}
