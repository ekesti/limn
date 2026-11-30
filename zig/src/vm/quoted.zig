const std = @import("std");
const cursor = @import("../cursor.zig");
const fmt = @import("format.zig");

const Emitter = fmt.Emitter;
const ExecResult = fmt.ExecResult;
const TokenKind = fmt.TokenKind;
const VMRule = fmt.VMRule;
const findNL = fmt.findNL;
const qf_colon_key = fmt.qf_colon_key;
const qf_escapes = fmt.qf_escapes;
const qf_has_prefix = fmt.qf_has_prefix;
const qf_multiline = fmt.qf_multiline;
const qf_raw = fmt.qf_raw;
const qf_triple = fmt.qf_triple;
const skipHSpace = fmt.skipHSpace;

pub inline fn quotedColonKind(src: []const u8, end: usize, base: TokenKind) TokenKind {
    const k = skipHSpace(src, end);
    if (k < src.len and src[k] == ':') return .property;
    return base;
}

pub fn execQuoted(src: []const u8, pos: usize, r: *const VMRule, e: *Emitter) ?ExecResult {
    const n = src.len;
    const sub = r.sub8;
    const q = r.quote_byte;
    var body_pos = pos + 1;
    if ((sub & qf_has_prefix) != 0) {
        if (!std.mem.startsWith(u8, src[pos..], r.open)) return null;
        const q_pos = pos + r.open.len;
        if (q_pos >= n or src[q_pos] != q) return null;
        body_pos = q_pos + 1;
    }

    const multiline = (sub & qf_multiline) != 0;
    const raw = (sub & qf_raw) != 0;
    const escapes = (sub & qf_escapes) != 0;

    if ((sub & qf_triple) != 0) {
        if (body_pos + 1 >= n or src[body_pos] != q or src[body_pos + 1] != q) return null;
        const close_seq = src[body_pos - 1 .. body_pos + 2];
        const end = scanStringKind(src, pos, body_pos + 2, close_seq, true, raw, escapes, r.emit, e);
        return .{ .end = end, .tr = r.trans };
    }

    if (raw) {
        const end = scanRawQuoted(src, body_pos, q, multiline);
        const kind = if ((sub & qf_colon_key) != 0) quotedColonKind(src, end, r.emit) else r.emit;
        e.emit(pos, end, kind);
        return .{ .end = end, .tr = r.trans };
    }

    const end = scanQuotedNonRaw(src, pos, body_pos, q, multiline, escapes, (sub & qf_colon_key) != 0, r.emit, e);
    return .{ .end = end, .tr = r.trans };
}

pub inline fn scanRawQuoted(src: []const u8, body_pos: usize, q: u8, multiline: bool) usize {
    const n = src.len;
    if (std.mem.indexOfScalar(u8, src[body_pos..], q)) |idx| {
        if (multiline) return body_pos + idx + 1;
        if (std.mem.indexOfScalar(u8, src[body_pos .. body_pos + idx], '\n')) |nl| {
            return body_pos + nl;
        }
        return body_pos + idx + 1;
    }
    if (!multiline) return findNL(src, body_pos, n);
    return n;
}

pub fn scanQuotedEscTail(
    src: []const u8,
    start: usize,
    esc_pos: usize,
    q: u8,
    multiline: bool,
    kind: TokenKind,
    e: *Emitter,
) usize {
    const n = src.len;
    var seg_start = start;
    var j = esc_pos;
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
            if (j > seg_start) e.emit(seg_start, j, kind);
            const esc_end = cursor.scanEscape(src, j);
            e.emit(j, esc_end, .escape);
            j = esc_end;
            seg_start = j;
            continue;
        }
        j += 1;
    }
    if (n > seg_start) e.emit(seg_start, n, kind);
    return n;
}

pub fn scanQuotedNonRaw(
    src: []const u8,
    pos: usize,
    scan_start: usize,
    q: u8,
    multiline: bool,
    escapes: bool,
    colon_key: bool,
    emit: TokenKind,
    e: *Emitter,
) usize {
    const n = src.len;
    var i = scan_start;
    var has_esc = false;
    while (i < n) {
        const c = src[i];
        if (c == q) {
            i += 1;
            break;
        }
        if (c == '\n' and !multiline) break;
        if (c == '\\' and i + 1 < n) {
            if (escapes) {
                has_esc = true;
                i = cursor.scanEscape(src, i);
            } else {
                i += 2;
            }
            continue;
        }
        i += 1;
    }
    const kind = if (colon_key) quotedColonKind(src, i, emit) else emit;
    if (!has_esc) {
        e.emit(pos, i, kind);
        return i;
    }
    var seg_start = pos;
    var j = scan_start;
    while (j < i) {
        const c = src[j];
        if (c == q) break;
        if (c == '\\' and j + 1 < i) {
            if (j > seg_start) e.emit(seg_start, j, kind);
            const esc_end = cursor.scanEscape(src, j);
            e.emit(j, esc_end, .escape);
            j = esc_end;
            seg_start = j;
            continue;
        }
        j += 1;
    }
    if (i > seg_start) e.emit(seg_start, i, kind);
    return i;
}

fn scanStringKind(
    src: []const u8,
    start: usize,
    body_pos: usize,
    close_delim: []const u8,
    multiline: bool,
    raw: bool,
    escapes: bool,
    kind: TokenKind,
    e: *Emitter,
) usize {
    const n = src.len;
    if (raw) {
        var end = if (std.mem.indexOf(u8, src[body_pos..], close_delim)) |idx|
            body_pos + idx + close_delim.len
        else
            n;
        if (!multiline) end = findNL(src, body_pos, end);
        e.emit(start, end, kind);
        return end;
    }

    const c0 = close_delim[0];
    const clen = close_delim.len;
    var seg_start = start;
    var i = body_pos;
    while (i < n) {
        const c = src[i];
        if (c == c0 and std.mem.startsWith(u8, src[i..], close_delim)) {
            const end = i + clen;
            e.emit(seg_start, end, kind);
            return end;
        }
        if (c == '\n' and !multiline) {
            if (i > seg_start) e.emit(seg_start, i, kind);
            return i;
        }
        if (c == '\\' and i + 1 < n) {
            if (escapes) {
                if (i > seg_start) e.emit(seg_start, i, kind);
                const esc_end = cursor.scanEscape(src, i);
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
