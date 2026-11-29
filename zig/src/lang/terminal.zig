const std = @import("std");
const cursor = @import("../cursor.zig");
const engine = @import("../engine.zig");
const shared = @import("shared.zig");
const wordtable = @import("../wordtable.zig");

const Emitter = engine.Emitter;
const Grammar = engine.Grammar;
const WordTable = wordtable.WordTable;

const log_units = [_][]const u8{ "ms", "us", "ns", "kb", "mb", "gb", "s", "m", "h" };

const ps_words: WordTable = WordTable.initComptime(true, &.{
    .{ .kind = .keyword, .words = "begin break catch class continue data do dynamicparam else elseif end enum exit filter finally for foreach from function if in param process return switch throw trap try until using while" },
});

const ps_ops: WordTable = WordTable.initComptime(true, &.{
    .{ .kind = .operator, .words = "eq ne gt lt ge le like notlike match notmatch contains notcontains in notin and or not xor band bor bxor bnot is isnot as f replace split join shl shr" },
});

const ps_consts: WordTable = WordTable.initComptime(true, &.{
    .{ .kind = .constant, .words = "true false null" },
});

const bat_cmd_words: WordTable = WordTable.initComptime(true, &.{
    .{ .kind = .keyword, .words = "echo if for else call start set setlocal endlocal goto exit shift rem" },
});

const bat_cond_words: WordTable = WordTable.initComptime(true, &.{
    .{ .kind = .keyword, .words = "not exist defined errorlevel equ neq lss leq gtr geq" },
});

const asm_words: WordTable = WordTable.initComptime(true, &.{
    .{ .kind = .keyword, .words = "mov movq movl movw movb movzx movsx movabs lea leaq push pushq pop popq add addq addl sub subq subl mul imul div idiv inc dec neg and or xor not shl shr sar sal rol ror cmp cmpq cmpl test jmp je jne jz jnz jg jge jl jle ja jae jb jbe call callq ret retq nop syscall sysenter int hlt ldr str stp ldp adrp adr b bl br blr cbz cbnz beq bne bgt blt svc addi ld sd lw sw jal jalr ecall section segment global extern bits db dw dd dq dt resb resw resd resq equ times" },
    .{ .kind = .variable, .words = "rax rbx rcx rdx rsi rdi rbp rsp r8 r9 r10 r11 r12 r13 r14 r15 rip eax ebx ecx edx esi edi ebp esp eip ax bx cx dx si di bp sp al bl cl dl ah bh ch dh xmm0 xmm1 xmm2 xmm3 xmm4 xmm5 xmm6 xmm7 x0 x1 x2 x3 x4 x5 x6 x7 x8 x9 x10 x11 x12 x13 x14 x15 x16 x17 x18 x19 x20 x21 x22 x23 x24 x25 x26 x27 x28 x29 x30 w0 w1 w2 w3 w4 w5 w6 w7 lr pc fp zero ra gp tp t0 t1 t2 t3 t4 t5 t6 s0 s1 s2 s3 s4 s5 s6 s7 a0 a1 a2 a3 a4 a5 a6 a7" },
});

const log_words: WordTable = WordTable.initComptime(true, &.{
    .{ .kind = .err, .words = "error err fatal panic crit critical alert emerg fail failed" },
    .{ .kind = .constant, .words = "warn warning deprecated true false null nil" },
    .{ .kind = .inserted, .words = "info ok success passed" },
    .{ .kind = .comment, .words = "debug trace verbose" },
});

inline fn isPsVarCont(c: u8) bool {
    return shared.isAsciiAlnum(c) or c == '_' or c == ':';
}

inline fn isPsDashParamBoundary(c: u8) bool {
    return c == ' ' or c == '\t' or c == '\n' or c == '\r' or c == '(' or c == '{' or c == '|' or c == ';' or c == ',' or c == '=';
}

fn scanPsDoubleString(src: []const u8, pos: usize, e: *Emitter) usize {
    const n = src.len;
    var i = pos + 1;
    var seg = pos;
    while (i < n) {
        const ch = src[i];
        if (ch == '"') {
            i += 1;
            e.emit(seg, i, .string);
            return i;
        }
        if (ch == '`' and i + 1 < n) {
            if (i > seg) e.emit(seg, i, .string);
            const esc_end = shared.nextRuneEnd(src, i + 1);
            e.emit(i, esc_end, .escape);
            i = esc_end;
            seg = i;
            continue;
        }
        if (ch == '$' and i + 1 < n) {
            if (src[i + 1] == '{') {
                if (i > seg) e.emit(seg, i, .string);
                var cur = cursor.Cursor.init(src, i + 2);
                _ = cur.scanBalanced('{', '}', false);
                e.emit(i, cur.pos, .variable);
                i = cur.pos;
                seg = i;
                continue;
            }
            if (cursor.isIdentStart(src[i + 1])) {
                if (i > seg) e.emit(seg, i, .string);
                var end = i + 2;
                while (end < n and isPsVarCont(src[end])) end += 1;
                e.emit(i, end, .variable);
                i = end;
                seg = i;
                continue;
            }
        }
        i += 1;
    }
    if (n > seg) e.emit(seg, n, .string);
    return n;
}

fn scanPsSingleString(src: []const u8, pos: usize, e: *Emitter) usize {
    const n = src.len;
    var i = pos + 1;
    while (i < n) {
        if (src[i] == '\'') {
            if (i + 1 < n and src[i + 1] == '\'') {
                i += 2;
                continue;
            }
            i += 1;
            e.emit(pos, i, .string);
            return i;
        }
        i += 1;
    }
    e.emit(pos, n, .string);
    return n;
}

fn isPsKeepCmdKeyword(w: []const u8) bool {
    const keep = [_][]const u8{ "else", "do", "try", "finally", "begin", "process", "end" };
    for (keep) |k| {
        if (std.ascii.eqlIgnoreCase(w, k)) return true;
    }
    return false;
}

fn scanPowerShell(src: []const u8, e: *Emitter) void {
    const n = src.len;
    var i: usize = 0;
    var cmd_pos = true;
    var expect_in = false;
    while (i < n and !e.stopped()) {
        const ch = src[i];
        if (ch == '<' and i + 1 < n and src[i + 1] == '#') {
            var cur = cursor.Cursor.init(src, i + 2);
            _ = cur.scanUntil("#>");
            cursor.emitCommentWithTodo(src, i, cur.pos, e);
            i = cur.pos;
        } else if (ch == '#') {
            i = shared.emitCommentEol(src, i, e);
        } else if (ch == '"') {
            i = scanPsDoubleString(src, i, e);
            cmd_pos = false;
        } else if (ch == '\'') {
            i = scanPsSingleString(src, i, e);
            cmd_pos = false;
        } else if (ch == '$') {
            if (i + 1 < n and src[i + 1] == '{') {
                var cur = cursor.Cursor.init(src, i + 2);
                _ = cur.scanBalanced('{', '}', false);
                e.emit(i, cur.pos, .variable);
                i = cur.pos;
            } else if (i + 1 < n and isPsVarCont(src[i + 1])) {
                var end = i + 2;
                while (end < n and isPsVarCont(src[end])) end += 1;
                var kind = ps_consts.lookup(src[i + 1 .. end]);
                if (kind == .plain) kind = .variable;
                e.emit(i, end, kind);
                i = end;
            } else {
                i += 1;
            }
            cmd_pos = false;
        } else if (ch == '-' and (i == 0 or isPsDashParamBoundary(src[i - 1])) and i + 1 < n and shared.isAsciiAlpha(src[i + 1])) {
            var end = i + 2;
            while (end < n and shared.isHyphenIdentCont(src[end])) end += 1;
            var kind = ps_ops.lookup(src[i + 1 .. end]);
            if (kind == .plain) kind = .property;
            e.emit(i, end, kind);
            i = end;
            cmd_pos = false;
        } else if (cursor.isIdentStart(ch) and (i == 0 or !shared.isHyphenIdentCont(src[i - 1]))) {
            var end = i + 1;
            while (end < n and shared.isHyphenIdentCont(src[end])) end += 1;
            const w = src[i..end];
            if (cmd_pos) {
                if (ps_words.lookup(w) == .keyword) {
                    e.emit(i, end, .keyword);
                    if (std.ascii.eqlIgnoreCase(w, "foreach")) {
                        cmd_pos = false;
                        expect_in = true;
                    } else if (!isPsKeepCmdKeyword(w)) {
                        cmd_pos = false;
                    }
                } else {
                    e.emit(i, end, .func);
                    cmd_pos = false;
                }
            } else if (expect_in and std.ascii.eqlIgnoreCase(w, "in")) {
                e.emit(i, end, .keyword);
                expect_in = false;
            } else if (cursor.hasCallParen(src, end)) {
                e.emit(i, end, .func);
            }
            i = end;
        } else if (cursor.isDigit(ch) and (i == 0 or !shared.isHyphenIdentCont(src[i - 1]))) {
            const end = cursor.scanNumber(src, i);
            e.emit(i, end, .number);
            i = end;
            cmd_pos = false;
        } else if (ch == ';' or ch == '{' or ch == '}') {
            e.emit(i, i + 1, .punctuation);
            i += 1;
            cmd_pos = true;
            expect_in = false;
        } else if (ch == '(' or ch == ')' or ch == '[' or ch == ']' or ch == '.' or ch == ',' or ch == ':') {
            e.emit(i, i + 1, .punctuation);
            i += 1;
            cmd_pos = false;
        } else if (ch == '&' or ch == '|') {
            if (i + 1 < n and src[i + 1] == ch) {
                e.emit(i, i + 2, .operator);
                i += 2;
            } else {
                e.emit(i, i + 1, .operator);
                i += 1;
            }
            cmd_pos = true;
        } else if (ch == '=') {
            if (i + 1 < n and src[i + 1] == '=') {
                e.emit(i, i + 2, .operator);
                i += 2;
                cmd_pos = false;
            } else {
                e.emit(i, i + 1, .operator);
                i += 1;
                cmd_pos = true;
            }
        } else if (ch == '+' or ch == '-' or ch == '*' or ch == '/' or ch == '%' or ch == '<' or ch == '>' or ch == '!') {
            e.emit(i, i + 1, .operator);
            i += 1;
            cmd_pos = false;
        } else if (ch == '\n') {
            cmd_pos = true;
            expect_in = false;
            i += 1;
        } else {
            i += 1;
        }
    }
}

inline fn isBatSpace(c: u8) bool {
    return c == ' ' or c == '\t' or c == '\r' or c == '\n';
}

fn isBatEchoEnd(src: []const u8, pos_in: usize) bool {
    var pos = pos_in;
    while (pos < src.len and (src[pos] == ' ' or src[pos] == '\t')) pos += 1;
    return pos == src.len or src[pos] == '\n' or src[pos] == '\r' or src[pos] == '&' or src[pos] == '|';
}

fn scanBat(src: []const u8, e: *Emitter) void {
    const n = src.len;
    var i: usize = 0;
    var line_start = true;
    var cmd_pos = true;
    var after_echo = false;
    var in_if = false;
    var expect_in = false;
    var expect_do = false;
    while (i < n and !e.stopped()) {
        const ch = src[i];
        if (ch == '\n') {
            line_start = true;
            cmd_pos = true;
            after_echo = false;
            in_if = false;
            expect_in = false;
            expect_do = false;
            i += 1;
            continue;
        }
        if (ch == ' ' or ch == '\t' or ch == '\r') {
            i += 1;
            continue;
        }
        if (line_start and ch == ':') {
            if (i + 1 < n and src[i + 1] == ':') {
                i = shared.emitCommentEol(src, i, e);
                line_start = false;
                cmd_pos = false;
                continue;
            }
            if (i + 1 < n and !isBatSpace(src[i + 1])) {
                var end = i + 2;
                while (end < n and !isBatSpace(src[end])) end += 1;
                e.emit(i, end, .section);
                i = end;
                line_start = false;
                cmd_pos = false;
                continue;
            }
        }
        if (line_start and i + 3 <= n and std.ascii.eqlIgnoreCase(src[i .. i + 3], "rem") and (i + 3 == n or isBatSpace(src[i + 3]))) {
            i = shared.emitCommentEol(src, i, e);
            line_start = false;
            cmd_pos = false;
            continue;
        }
        if (ch == '"') {
            var end = i + 1;
            while (end < n and src[end] != '"' and src[end] != '\n') end += 1;
            if (end < n and src[end] == '"') end += 1;
            e.emit(i, end, .string);
            i = end;
            cmd_pos = false;
            after_echo = false;
        } else if (ch == '%') {
            if (i + 2 < n and src[i + 1] == '%' and shared.isAsciiAlpha(src[i + 2])) {
                e.emit(i, i + 3, .variable);
                i += 3;
            } else if (i + 2 < n and src[i + 1] == '~' and shared.isAsciiAlnum(src[i + 2])) {
                var end = i + 3;
                while (end < n and shared.isAsciiAlnum(src[end])) end += 1;
                e.emit(i, end, .variable);
                i = end;
            } else if (i + 1 < n and (cursor.isDigit(src[i + 1]) or src[i + 1] == '*')) {
                e.emit(i, i + 2, .variable);
                i += 2;
            } else if (i + 1 < n and cursor.isIdentStart(src[i + 1])) {
                var end = i + 2;
                while (end < n and cursor.isIdentCont(src[end])) end += 1;
                if (end < n and src[end] == '%') {
                    end += 1;
                    e.emit(i, end, .variable);
                    i = end;
                } else {
                    i += 1;
                }
            } else {
                i += 1;
            }
            cmd_pos = false;
            after_echo = false;
        } else if (ch == '!' and i + 1 < n and cursor.isIdentStart(src[i + 1])) {
            var end = i + 2;
            while (end < n and cursor.isIdentCont(src[end])) end += 1;
            if (end < n and src[end] == '!') {
                end += 1;
                e.emit(i, end, .variable);
                i = end;
            } else {
                i += 1;
            }
            cmd_pos = false;
            after_echo = false;
        } else if (cursor.isIdentStart(ch)) {
            var end = i + 1;
            while (end < n and cursor.isIdentCont(src[end])) end += 1;
            const w = src[i..end];
            if (cmd_pos) {
                if (bat_cmd_words.lookup(w) == .keyword) {
                    e.emit(i, end, .keyword);
                    if (std.ascii.eqlIgnoreCase(w, "echo")) {
                        cmd_pos = false;
                        after_echo = true;
                    } else if (std.ascii.eqlIgnoreCase(w, "if")) {
                        cmd_pos = false;
                        in_if = true;
                    } else if (std.ascii.eqlIgnoreCase(w, "for")) {
                        cmd_pos = false;
                        expect_in = true;
                    } else if (std.ascii.eqlIgnoreCase(w, "else") or std.ascii.eqlIgnoreCase(w, "call") or std.ascii.eqlIgnoreCase(w, "start")) {
                        cmd_pos = true;
                    } else {
                        cmd_pos = false;
                    }
                } else {
                    e.emit(i, end, .func);
                    cmd_pos = false;
                }
            } else if (after_echo) {
                after_echo = false;
                if ((std.ascii.eqlIgnoreCase(w, "on") or std.ascii.eqlIgnoreCase(w, "off")) and isBatEchoEnd(src, end)) {
                    e.emit(i, end, .keyword);
                }
            } else if (in_if and bat_cond_words.lookup(w) == .keyword) {
                e.emit(i, end, .keyword);
            } else if (expect_in and std.ascii.eqlIgnoreCase(w, "in")) {
                e.emit(i, end, .keyword);
                expect_in = false;
                expect_do = true;
            } else if (expect_do and std.ascii.eqlIgnoreCase(w, "do")) {
                e.emit(i, end, .keyword);
                expect_do = false;
                cmd_pos = true;
            }
            i = end;
        } else if (cursor.isDigit(ch)) {
            const end = cursor.scanNumber(src, i);
            e.emit(i, end, .number);
            i = end;
            cmd_pos = false;
            after_echo = false;
        } else if (ch == '&' or ch == '|') {
            e.emit(i, i + 1, .operator);
            i += 1;
            cmd_pos = true;
            after_echo = false;
            in_if = false;
            expect_in = false;
            expect_do = false;
        } else if (ch == '@') {
            e.emit(i, i + 1, .operator);
            i += 1;
            after_echo = false;
        } else if (ch == '>' or ch == '<' or ch == '=') {
            e.emit(i, i + 1, .operator);
            i += 1;
            cmd_pos = false;
            after_echo = false;
        } else if (ch == '(') {
            e.emit(i, i + 1, .punctuation);
            i += 1;
            cmd_pos = !expect_do;
            in_if = false;
            after_echo = false;
        } else if (ch == ')') {
            e.emit(i, i + 1, .punctuation);
            i += 1;
            cmd_pos = false;
            after_echo = false;
        } else if (ch == '.' or ch == ',') {
            e.emit(i, i + 1, .punctuation);
            i += 1;
            after_echo = false;
        } else {
            i += 1;
            after_echo = false;
        }
        line_start = false;
    }
}

fn scanAsm(src: []const u8, e: *Emitter) void {
    const n = src.len;
    var i: usize = 0;
    var line_start = true;
    var expect_instr = true;
    while (i < n and !e.stopped()) {
        const ch = src[i];
        if (ch == '\n') {
            line_start = true;
            expect_instr = true;
            i += 1;
            continue;
        }
        if (ch == ' ' or ch == '\t' or ch == '\r') {
            i += 1;
            continue;
        }
        if (ch == ';') {
            i = shared.emitCommentEol(src, i, e);
        } else if (ch == '/' and i + 1 < n and src[i + 1] == '/') {
            i = shared.emitCommentEol(src, i, e);
        } else if (ch == '/' and i + 1 < n and src[i + 1] == '*') {
            var cur = cursor.Cursor.init(src, i + 2);
            _ = cur.scanUntil("*/");
            cursor.emitCommentWithTodo(src, i, cur.pos, e);
            i = cur.pos;
            if (i > 0 and src[i - 1] == '\n') {
                line_start = true;
                expect_instr = true;
            } else {
                line_start = false;
            }
            continue;
        } else if (ch == '#') {
            if (line_start or i + 1 >= n or isBatSpace(src[i + 1])) {
                i = shared.emitCommentEol(src, i, e);
            } else {
                e.emit(i, i + 1, .operator);
                i += 1;
            }
        } else if (ch == '"' or ch == '\'') {
            i = shared.scanQuotedEscaped(src, i, ch, false, e);
            expect_instr = false;
        } else if (ch == '%') {
            if (i + 1 < n and shared.isAsciiAlnum(src[i + 1])) {
                var end = i + 2;
                while (end < n and shared.isAsciiAlnum(src[end])) end += 1;
                e.emit(i, end, .variable);
                i = end;
            } else {
                i += 1;
            }
            expect_instr = false;
        } else if (ch == '.') {
            if (i + 1 < n and cursor.isIdentStart(src[i + 1])) {
                var end = i + 2;
                while (end < n and (cursor.isIdentCont(src[end]) or src[end] == '.')) end += 1;
                if (end < n and src[end] == ':') {
                    end += 1;
                    e.emit(i, end, .section);
                    expect_instr = true;
                } else {
                    e.emit(i, end, .keyword);
                    expect_instr = false;
                }
                i = end;
            } else {
                e.emit(i, i + 1, .punctuation);
                i += 1;
                expect_instr = false;
            }
        } else if (cursor.isIdentStart(ch)) {
            var end = i + 1;
            while (end < n and cursor.isIdentCont(src[end])) end += 1;
            if (end < n and src[end] == ':') {
                end += 1;
                e.emit(i, end, .section);
                expect_instr = true;
            } else {
                const kind = asm_words.lookup(src[i..end]);
                if (expect_instr) {
                    if (kind == .keyword or kind == .variable) e.emit(i, end, kind);
                    expect_instr = false;
                } else if (kind == .variable) {
                    e.emit(i, end, kind);
                }
            }
            i = end;
        } else if (cursor.isDigit(ch)) {
            const end = cursor.scanNumber(src, i);
            e.emit(i, end, .number);
            i = end;
        } else if (ch == '$') {
            if (i + 1 < n and cursor.isDigit(src[i + 1])) {
                const end = cursor.scanNumber(src, i + 1);
                e.emit(i, end, .number);
                i = end;
            } else if (i + 1 < n and cursor.isHexDigit(src[i + 1])) {
                var end = i + 2;
                while (end < n and cursor.isHexDigit(src[end])) end += 1;
                e.emit(i, end, .number);
                i = end;
            } else {
                e.emit(i, i + 1, .operator);
                i += 1;
            }
        } else if (ch == '(' or ch == ')' or ch == '[' or ch == ']' or ch == ',' or ch == ':') {
            e.emit(i, i + 1, .punctuation);
            i += 1;
        } else if (ch == '+' or ch == '-' or ch == '*' or ch == '/') {
            e.emit(i, i + 1, .operator);
            i += 1;
        } else {
            i += 1;
        }
        line_start = false;
    }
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

fn scanLog(src: []const u8, e: *Emitter) void {
    const n = src.len;
    var i: usize = 0;
    while (i < n and !e.stopped()) {
        const ch = src[i];
        if (ch == 'h' and (std.mem.startsWith(u8, src[i..], "http://") or std.mem.startsWith(u8, src[i..], "https://"))) {
            var end = i;
            while (end < n) {
                const c = src[end];
                if (isBatSpace(c) or c == '"' or c == '\'' or c == '<' or c == '>' or c == ')' or c == ']' or c == '}' or c == ',') break;
                end += 1;
            }
            e.emit(i, end, .string);
            i = end;
        } else if (ch == '"' or ch == '\'') {
            i = shared.scanQuotedEscaped(src, i, ch, false, e);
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

const ps_grammar: Grammar = Grammar.init("powershell", &scanPowerShell, &.{ "ps1", "pwsh" });
const bat_grammar: Grammar = Grammar.init("bat", &scanBat, &.{ "cmd", "batch" });
const asm_grammar: Grammar = Grammar.init("asm", &scanAsm, &.{ "s", "nasm", "assembly" });
const log_grammar: Grammar = Grammar.init("log", &scanLog, &.{"logs"});

/// Returns the PowerShell grammar.
pub fn powershell() *const Grammar {
    return &ps_grammar;
}

/// Returns the Windows batch script grammar.
pub fn bat() *const Grammar {
    return &bat_grammar;
}

/// Returns the Assembly grammar (x86-64, ARM64, RISC-V).
pub fn @"asm"() *const Grammar {
    return &asm_grammar;
}

/// Returns the structured/plain log grammar.
pub fn log() *const Grammar {
    return &log_grammar;
}
