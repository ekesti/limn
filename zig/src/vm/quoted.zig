const std = @import("std");
const cursor = @import("../cursor.zig");
const fmt = @import("format.zig");

const CompiledVM = fmt.CompiledVM;
const Emitter = fmt.Emitter;
const ExecResult = fmt.ExecResult;
const QuotedRule = fmt.QuotedRule;
const TokenKind = fmt.TokenKind;

const quote_class: [256]u8 = blk: {
    var t: [256]u8 = @splat(0);
    t['\n'] = 1 << 0;
    t['\\'] = 1 << 1;
    t['"'] = 1 << 2;
    t['\''] = 1 << 3;
    t['`'] = 1 << 4;
    break :blk t;
};

pub fn quoteStopMask(q: u8, multiline: bool) u8 {
    const base: u8 = (1 << 1) | if (multiline) @as(u8, 0) else @as(u8, 1 << 0);
    return switch (q) {
        '"' => base | (1 << 2),
        '\'' => base | (1 << 3),
        '`' => base | (1 << 4),
        else => 0,
    };
}

pub fn execQuoted(src: []const u8, pos: usize, r: *const QuotedRule, cm: *const CompiledVM, e: *Emitter) ?ExecResult {
    const n = src.len;
    const flags = r.flags;
    const q = r.quote_byte;
    var body_pos = pos + 1;
    if ((flags & fmt.qf_has_prefix) != 0) {
        const prefix = cm.str(r.prefix_idx);
        if (!fmt.matchPrefix(src, pos, prefix, (flags & fmt.qf_prefix_fold) != 0)) return null;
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

    if (esc_mode == fmt.qesc_doubled) {
        const end = scanDoubledQuoted(src, pos, body_pos, q, multiline, r.emit, e);
        return .{ .end = end, .tr = r.trans };
    }

    if (esc_mode == fmt.qesc_none) {
        const end = scanRawQuoted(src, body_pos, q, multiline);
        e.emit(pos, end, r.emit);
        return .{ .end = end, .tr = r.trans };
    }

    const end = scanFastBackslashQuoted(src, pos, body_pos, q, multiline, r.stop_mask, esc_mode == fmt.qesc_backslash, r.esc_flags, r.emit, e);
    return .{ .end = end, .tr = r.trans };
}

pub inline fn scanFastQuoted(src: []const u8, pos: usize, r: *const QuotedRule, e: *Emitter) usize {
    const esc_mode = r.flags & fmt.qf_esc_mask;
    const multiline = (r.flags & fmt.qf_multiline) != 0;
    if (esc_mode == fmt.qesc_none) {
        const end = scanRawQuoted(src, pos + 1, r.quote_byte, multiline);
        e.emit(pos, end, r.emit);
        return end;
    }
    return scanFastBackslashQuoted(src, pos, pos + 1, r.quote_byte, multiline, r.stop_mask, esc_mode == fmt.qesc_backslash, r.esc_flags, r.emit, e);
}

inline fn scanFastBackslashQuoted(
    src: []const u8,
    start: usize,
    body_pos: usize,
    q: u8,
    multiline: bool,
    stop_mask: u8,
    emit_esc: bool,
    esc_flags: u8,
    kind: TokenKind,
    e: *Emitter,
) usize {
    if (stop_mask != 0) {
        const n = src.len;
        var j = body_pos;
        while (j < n and (quote_class[src[j]] & stop_mask) == 0) j += 1;
        if (j < n and src[j] == '\\') {
            return scanQuotedBackslash(src, start, j, q, multiline, emit_esc, esc_flags, kind, e);
        }
        const end = if (j < n and src[j] == q) j + 1 else j;
        e.emit(start, end, kind);
        return end;
    }
    return scanQuotedBackslash(src, start, body_pos, q, multiline, emit_esc, esc_flags, kind, e);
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
        const c = src[i];
        if (c == q) {
            if (i + 1 < n and src[i + 1] == q) {
                if (i > seg_start) e.emit(seg_start, i, kind);
                e.emit(i, i + 2, .escape);
                i += 2;
                seg_start = i;
                continue;
            }
            e.emit(seg_start, i + 1, kind);
            return i + 1;
        }
        if (c == '\n' and !multiline) {
            if (i > seg_start) e.emit(seg_start, i, kind);
            return i;
        }
        i += 1;
    }
    if (n > seg_start) e.emit(seg_start, n, kind);
    return n;
}

inline fn scanRawQuoted(src: []const u8, body_pos: usize, q: u8, multiline: bool) usize {
    const n = src.len;
    if (std.mem.indexOfScalar(u8, src[body_pos..], q)) |idx| {
        if (multiline) return body_pos + idx + 1;
        if (std.mem.indexOfScalar(u8, src[body_pos .. body_pos + idx], '\n')) |nl| {
            return body_pos + nl;
        }
        return body_pos + idx + 1;
    }
    if (!multiline) return fmt.findNL(src, body_pos, n);
    return n;
}

fn scanQuotedBackslash(
    src: []const u8,
    start: usize,
    scan_start: usize,
    q: u8,
    multiline: bool,
    emit_esc: bool,
    esc_flags: u8,
    kind: TokenKind,
    e: *Emitter,
) usize {
    const n = src.len;
    var seg_start = start;
    var j = scan_start;
    while (j < n) {
        const c = src[j];
        if (c == q) {
            e.emit(seg_start, j + 1, kind);
            return j + 1;
        }
        if (c == '\n' and !multiline) {
            if (j > seg_start) e.emit(seg_start, j, kind);
            return j;
        }
        if (c == '\\' and j + 1 < n) {
            if (emit_esc) {
                if (j > seg_start) e.emit(seg_start, j, kind);
                const esc_end = cursor.scanEscape(src, j, esc_flags);
                e.emit(j, esc_end, .escape);
                j = esc_end;
                seg_start = j;
                continue;
            }
            if (!multiline and src[j + 1] == '\n') {
                j += 1;
                continue;
            }
            j += 2;
            continue;
        }
        j += 1;
    }
    if (n > seg_start) e.emit(seg_start, n, kind);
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
        e.emit(start, end, kind);
        return end;
    }

    const emit_esc = esc_mode == fmt.qesc_backslash;
    var seg_start = start;
    var i = body_pos;
    while (i < n) {
        const c = src[i];
        if (c == c0 and std.mem.startsWith(u8, src[i..], close_delim)) {
            var end = i + clen;
            var extra: usize = 0;
            while (extra < 2 and end < n and src[end] == c0) : (extra += 1) {
                end += 1;
            }
            e.emit(seg_start, end, kind);
            return end;
        }
        if (c == '\\' and i + 1 < n) {
            if (emit_esc) {
                if (i > seg_start) e.emit(seg_start, i, kind);
                const esc_end = cursor.scanEscape(src, i, esc_flags);
                e.emit(i, esc_end, .escape);
                i = esc_end;
                seg_start = i;
                continue;
            }
            i += 2;
            continue;
        }
        i += 1;
    }
    if (n > seg_start) e.emit(seg_start, n, kind);
    return n;
}
