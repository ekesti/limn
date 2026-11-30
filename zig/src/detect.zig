const std = @import("std");
const cursor = @import("cursor.zig");
const gen = @import("generated/detect.zig");

fn isSimpleKey(bytes: []const u8) bool {
    if (bytes.len == 0) return false;
    for (bytes) |ch| {
        if (!(cursor.isIdentCont(ch) or ch == '-' or ch == '.')) return false;
    }
    return true;
}

fn containsBytes(hay: []const u8, needle: []const u8) bool {
    return std.mem.indexOf(u8, hay, needle) != null;
}

fn addHits(scores: *[gen.lang_count]i32, hits: []const gen.Hit) void {
    for (hits) |h| {
        scores[h.lang] += h.pts;
    }
}

fn evalLine(scores: *[gen.lang_count]i32, line: []const u8) void {
    for (gen.line_rules) |r| {
        switch (r.kind) {
            gen.line_wrap => {
                if (line.len > 2 and line[0] == r.a[0]) {
                    const tl = std.mem.trim(u8, line, " \t\r");
                    if (tl.len > 2 and tl[tl.len - 1] == r.b[0] and
                        (r.forbid.len == 0 or std.mem.indexOfAny(u8, tl, r.forbid) == null))
                    {
                        addHits(scores, r.hits);
                    }
                }
            },
            gen.line_key_sep => {
                if (std.mem.indexOfScalar(u8, line, r.a[0])) |pos| {
                    if (pos > 0) {
                        const key = if (r.flags & gen.lr_trim_key != 0)
                            std.mem.trim(u8, line[0..pos], " \t\r")
                        else
                            line[0..pos];
                        if (isSimpleKey(key) and
                            (r.flags & gen.lr_space_or_eol == 0 or pos + 1 == line.len or line[pos + 1] == ' '))
                        {
                            if (r.b.len > 0 and std.mem.indexOfAny(u8, line, r.b) != null) {
                                addHits(scores, r.alt_hits);
                            } else {
                                addHits(scores, r.hits);
                            }
                        }
                    }
                }
            },
            gen.line_contains => {
                if (containsBytes(line, r.a) and
                    (r.b.len == 0 or containsBytes(line, r.b)) and
                    (r.forbid.len == 0 or !containsBytes(line, r.forbid)))
                {
                    addHits(scores, r.hits);
                }
            },
            else => {},
        }
    }
}

/// Guesses the canonical language name for src using O(1) prefix inspection
/// and a single-pass table-driven scorer. Returns "plain" if confidence is low.
pub fn detect(src_in: []const u8) [:0]const u8 {
    var src = src_in;
    if (src.len > gen.max_bytes) {
        var cut = gen.max_bytes;
        while (cut > 0 and (src[cut] & 0xc0) == 0x80) cut -= 1;
        src = src[0..cut];
    }
    const trimmed = std.mem.trim(u8, src, " \t\n\r");
    if (trimmed.len == 0) return "plain";

    if (std.mem.startsWith(u8, trimmed, "#!")) {
        const after = trimmed[2..];
        const shebang = if (std.mem.indexOfScalar(u8, after, '\n')) |nl| after[0..nl] else after;
        for (gen.shebangs) |r| {
            if (containsBytes(shebang, r.needle)) return r.lang;
        }
    }
    for (gen.prefixes) |r| {
        const matched = if (r.fold)
            std.ascii.startsWithIgnoreCase(trimmed, r.prefix)
        else
            std.mem.startsWith(u8, trimmed, r.prefix);
        if (!matched) continue;
        if (r.contains.len > 0 and !containsBytes(trimmed[r.prefix.len..], r.contains)) continue;
        if (r.any_of.len > 0) {
            var ok = false;
            for (r.any_of) |needle| {
                if (containsBytes(trimmed, needle)) {
                    ok = true;
                    break;
                }
            }
            if (!ok) continue;
        }
        return r.lang;
    }

    var scores: [gen.lang_count]i32 = @splat(0);
    const first = trimmed[0];
    const last = trimmed[trimmed.len - 1];
    for (gen.wraps) |r| {
        if (first == r.open and last == r.close) {
            addHits(&scores, r.hits);
            break;
        }
    }

    const n = src.len;
    var i: usize = 0;
    var at_line_start = true;
    var flags: u32 = 0;

    while (i < n) {
        if (at_line_start) {
            const line_start_pos = i;
            while (i < n and (src[i] == ' ' or src[i] == '\t')) i += 1;
            if (i >= n) break;
            at_line_start = false;
            const rest = src[i..];
            const line = if (std.mem.indexOfScalar(u8, rest, '\n')) |nl| rest[0..nl] else rest;
            const c0 = src[i];
            if (c0 < 128) {
                const lo: usize = gen.line_prefix_idx[c0];
                const hi: usize = gen.line_prefix_idx[c0 + 1];
                for (gen.line_prefixes[lo..hi]) |r| {
                    if (r.flags & gen.lp_at_col0 != 0 and i != line_start_pos) continue;
                    if (!std.mem.startsWith(u8, rest, r.prefix)) continue;
                    if (r.flags & gen.lp_not_repeat != 0 and (rest.len <= r.prefix.len or rest[r.prefix.len] == c0)) continue;
                    addHits(&scores, r.hits);
                    break;
                }
            }
            evalLine(&scores, line);
        }

        const ch = src[i];
        if (ch == '\n') {
            at_line_start = true;
            i += 1;
            continue;
        }

        if (cursor.isIdentStart(ch)) {
            const start = i;
            i += 1;
            while (i < n and cursor.isIdentCont(src[i])) i += 1;
            if (ch < 128) {
                const w = src[start..i];
                const lo: usize = gen.word_idx[ch];
                const hi: usize = gen.word_idx[ch + 1];
                for (gen.words[lo..hi]) |r| {
                    if (r.word.len == w.len and std.mem.eql(u8, r.word, w)) {
                        if (r.after.len > 0 and !std.mem.startsWith(u8, src[i..], r.after)) continue;
                        if (r.before.len > 0 and (start < r.before.len or !std.mem.eql(u8, src[start - r.before.len .. start], r.before))) continue;
                        addHits(&scores, r.hits);
                        break;
                    }
                }
            }
            continue;
        }

        var step: usize = 1;
        if (ch < 128) {
            const lo: usize = gen.symbol_idx[ch];
            const hi: usize = gen.symbol_idx[ch + 1];
            for (gen.symbols[lo..hi]) |r| {
                if (std.mem.startsWith(u8, src[i..], r.token)) {
                    flags |= r.flag;
                    addHits(&scores, r.hits);
                    step = r.advance;
                    break;
                }
            }
        }
        i += step;
    }

    if (flags != 0) {
        for (gen.boosts) |r| {
            if (flags & r.req_flag == 0) continue;
            const s = scores[r.src];
            const rv = scores[r.rival];
            if (s > 0 and (s > rv or (r.win_tie and s == rv))) {
                scores[r.dst] += s + r.bonus;
            }
        }
    }

    var best_idx: ?usize = null;
    var best_score: i32 = gen.min_score;
    for (scores, 0..) |s, idx| {
        if (s > best_score) {
            best_score = s;
            best_idx = idx;
        }
    }
    return if (best_idx) |idx| gen.lang_names[idx] else "plain";
}
