const std = @import("std");
const cursor = @import("../cursor.zig");
const fmt = @import("format.zig");

const CompiledVM = fmt.CompiledVM;
const Emitter = fmt.Emitter;
const ExecResult = fmt.ExecResult;
const QuotedRule = fmt.QuotedRule;
const TokenKind = fmt.TokenKind;

pub fn execQuoted(src: []const u8, pos: usize, r: *const QuotedRule, cm: *const CompiledVM, e: *Emitter) ?ExecResult {
    const n = src.len;
    const flags = r.flags;
    const q = r.quote_byte;
    var body_pos = pos + 1;
    if ((flags & fmt.qf_has_prefix) != 0) {
        const prefix = cm.str(r.prefix_idx);
        const fold = (flags & fmt.qf_prefix_fold) != 0;
        if (!fmt.matchPrefix(src, pos, prefix, fold)) return null;
        const q_pos = pos + prefix.len;
        if (q_pos >= n or src[q_pos] != q) return null;
        body_pos = q_pos + 1;
    }

    const esc_mode = flags & fmt.qf_esc_mask;
    const multiline = (flags & fmt.qf_multiline) != 0;

    if ((flags & fmt.qf_triple) != 0) {
        if (body_pos + 1 >= n or src[body_pos] != q or src[body_pos + 1] != q) return null;
        const close_seq = src[body_pos - 1 .. body_pos + 2];
        const end = scanTripleQuoted(src, pos, body_pos + 2, close_seq, esc_mode, r.esc_flags, r.emit, e);
        return .{ .end = end, .tr = r.trans };
    }

    const end = if (esc_mode == fmt.qesc_doubled)
        scanDoubledQuoted(src, pos, body_pos, q, multiline, r.emit, e)
    else
        scanSimpleQuoted(src, pos, body_pos, r, e);
    return .{ .end = end, .tr = r.trans };
}

pub inline fn scanSimpleQuoted(
    src: []const u8,
    start: usize,
    body_pos: usize,
    r: *const QuotedRule,
    e: *Emitter,
) usize {
    const n = src.len;
    const q = r.quote_byte;
    const esc_mode = r.flags & fmt.qf_esc_mask;
    const multiline = (r.flags & fmt.qf_multiline) != 0;
    if (esc_mode == fmt.qesc_none) {
        const end = scanRawQuoted(src, body_pos, q, multiline);
        e.emitVM(start, end, r.emit);
        return end;
    }
    const rel = if (multiline)
        cursor.findByte2(src[body_pos..], q, '\\')
    else
        cursor.findByte3(src[body_pos..], q, '\\', '\n');
    const idx = rel orelse {
        e.emitVM(start, n, r.emit);
        return n;
    };
    const hit = body_pos + idx;
    const c = src[hit];
    if (c == q) {
        e.emitVM(start, hit + 1, r.emit);
        return hit + 1;
    }
    if (c == '\n') {
        e.emitVM(start, hit, r.emit);
        return hit;
    }
    return scanQuotedBackslashFrom(src, start, hit, q, multiline, esc_mode == fmt.qesc_backslash, r.esc_flags, r.emit, e);
}

inline fn scanRawQuoted(src: []const u8, body_pos: usize, q: u8, multiline: bool) usize {
    const n = src.len;
    if (multiline) {
        return if (std.mem.indexOfScalar(u8, src[body_pos..], q)) |idx| body_pos + idx + 1 else n;
    }
    if (cursor.findByte2(src[body_pos..], q, '\n')) |idx| {
        const hit = body_pos + idx;
        return if (src[hit] == q) hit + 1 else hit;
    }
    return n;
}

fn scanDoubledQuoted(
    src: []const u8,
    start: usize,
    body_pos: usize,
    q: u8,
    multiline: bool,
    kind: TokenKind,
    e: *Emitter,
) usize {
    const n = src.len;
    var seg_start = start;
    var i = body_pos;
    while (i < n) {
        const rel = if (multiline)
            std.mem.indexOfScalar(u8, src[i..], q)
        else
            cursor.findByte2(src[i..], q, '\n');
        const idx = rel orelse break;
        i += idx;
        if (src[i] == q) {
            if (i + 1 < n and src[i + 1] == q) {
                if (i > seg_start) e.emitVM(seg_start, i, kind);
                e.emitVM(i, i + 2, .escape);
                i += 2;
                seg_start = i;
                continue;
            }
            e.emitVM(seg_start, i + 1, kind);
            return i + 1;
        }
        if (i > seg_start) e.emitVM(seg_start, i, kind);
        return i;
    }
    if (n > seg_start) e.emitVM(seg_start, n, kind);
    return n;
}

noinline fn scanQuotedBackslashFrom(
    src: []const u8,
    start: usize,
    first_bs: usize,
    q: u8,
    multiline: bool,
    emit_esc: bool,
    esc_flags: u8,
    kind: TokenKind,
    e: *Emitter,
) usize {
    @branchHint(.cold);
    const n = src.len;
    var seg_start = start;
    var j = first_bs;
    while (j < n) {
        const c = src[j];
        if (c == q) {
            e.emitVM(seg_start, j + 1, kind);
            return j + 1;
        }
        if (c == '\n') {
            if (j > seg_start) e.emitVM(seg_start, j, kind);
            return j;
        }
        if (c == '\\') {
            if (j + 1 >= n) break;
            if (emit_esc) {
                if (j > seg_start) e.emitVM(seg_start, j, kind);
                const esc_end = cursor.scanEscape(src, j, esc_flags);
                e.emitVM(j, esc_end, .escape);
                j = esc_end;
                seg_start = j;
            } else if (!multiline and src[j + 1] == '\n') {
                j += 1;
            } else {
                j += 2;
            }
            if (j >= n) break;
        }
        const rel = if (multiline)
            cursor.findByte2(src[j..], q, '\\')
        else
            cursor.findByte3(src[j..], q, '\\', '\n');
        j += rel orelse break;
    }
    if (n > seg_start) e.emitVM(seg_start, n, kind);
    return n;
}

fn scanTripleQuoted(
    src: []const u8,
    start: usize,
    body_pos: usize,
    close_delim: []const u8,
    esc_mode: u8,
    esc_flags: u8,
    kind: TokenKind,
    e: *Emitter,
) usize {
    const n = src.len;
    const c0 = close_delim[0];
    const clen = close_delim.len;
    if (esc_mode == fmt.qesc_none) {
        var end: usize = if (std.mem.indexOf(u8, src[body_pos..], close_delim)) |idx|
            body_pos + idx + clen
        else
            n;
        var extra: usize = 0;
        while (extra < 2 and end < n and src[end] == c0) : (extra += 1) {
            end += 1;
        }
        e.emitVM(start, end, kind);
        return end;
    }

    const emit_esc = esc_mode == fmt.qesc_backslash;
    var seg_start = start;
    var i = body_pos;
    while (i < n) {
        const rel = cursor.findByte2(src[i..], c0, '\\') orelse break;
        i += rel;
        if (src[i] == c0) {
            if (std.mem.startsWith(u8, src[i..], close_delim)) {
                var end = i + clen;
                var extra: usize = 0;
                while (extra < 2 and end < n and src[end] == c0) : (extra += 1) {
                    end += 1;
                }
                e.emitVM(seg_start, end, kind);
                return end;
            }
            i += 1;
            continue;
        }
        if (i + 1 >= n) break;
        if (emit_esc) {
            if (i > seg_start) e.emitVM(seg_start, i, kind);
            const esc_end = cursor.scanEscape(src, i, esc_flags);
            e.emitVM(i, esc_end, .escape);
            i = esc_end;
            seg_start = i;
            continue;
        }
        i += 2;
    }
    if (n > seg_start) e.emitVM(seg_start, n, kind);
    return n;
}
