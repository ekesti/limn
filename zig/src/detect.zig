const std = @import("std");
const engine = @import("engine.zig");
const gen = @import("generated/detect.zig");

fn isASCIIWS(c: u8) bool {
    return c == ' ' or c == '\t' or c == '\n' or c == '\r';
}

fn isAlpha(c: u8) bool {
    return (c >= 'A' and c <= 'Z') or (c >= 'a' and c <= 'z');
}

fn isDigit(c: u8) bool {
    return c >= '0' and c <= '9';
}

fn isIdentStart(c: u8) bool {
    return isAlpha(c) or c == '_';
}

fn isIdentCont(c: u8) bool {
    return isAlpha(c) or isDigit(c) or c == '_';
}

fn isDelim(c: u8) bool {
    return c == '(' or c == ')' or c == '[' or c == ']' or c == '{' or c == '}' or c == ';' or c == ',';
}

fn containsBytes(hay: []const u8, needle: []const u8) bool {
    return std.mem.indexOf(u8, hay, needle) != null;
}

fn checkFastPrefix(b: []const u8) ?[:0]const u8 {
    var ts: usize = 0;
    const n = b.len;
    while (ts < n and isASCIIWS(b[ts])) : (ts += 1) {}
    var te: usize = n;
    while (te > ts and isASCIIWS(b[te - 1])) : (te -= 1) {}
    if (ts >= te) return "plain";

    const s = b[ts..te];
    if (s.len >= 2 and s[0] == '#' and s[1] == '!') {
        const line = if (std.mem.indexOfScalar(u8, s, '\n')) |nl| s[0..nl] else s;
        for (gen.shebangs) |r| {
            if (containsBytes(line, r.needle)) return r.lang;
        }
    }
    for (gen.prefixes) |r| {
        const matched = if (r.fold)
            std.ascii.startsWithIgnoreCase(s, r.prefix)
        else
            std.mem.startsWith(u8, s, r.prefix);
        if (matched) return r.lang;
    }
    return null;
}

fn isqrt64(x: i64) i64 {
    if (x <= 0) return 0;
    var r: i64 = 1;
    while (r * r <= x) r <<= 1;
    var lo: i64 = r >> 1;
    var hi: i64 = r;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (mid <= @divTrunc(x, mid)) {
            lo = mid;
        } else {
            hi = mid - 1;
        }
    }
    return lo;
}

const fnv32_offset: u32 = 2166136261;
const fnv32_prime: u32 = 16777619;

fn fnv32Feed(init: u32, s: []const u8) u32 {
    var h = init;
    for (s) |c| {
        h ^= c;
        h *%= fnv32_prime;
    }
    return h;
}

fn lookupHash(h: u32) ?usize {
    var lo: usize = 0;
    var hi: usize = gen.feat_count;
    while (lo < hi) {
        const mid = lo + (hi - lo) / 2;
        const v = gen.feat_hash[mid];
        if (v < h) {
            lo = mid + 1;
        } else if (v > h) {
            hi = mid;
        } else {
            return mid;
        }
    }
    return null;
}

const Scorer = struct {
    scores: [gen.lang_count]i32 = @splat(0),
    seen: [(gen.feat_count + 63) / 64]u64 = @splat(0),
    hits: usize = 0,

    fn addHash(self: *Scorer, h: u32) void {
        const id = lookupHash(h) orelse return;
        const word = id >> 6;
        const bit: u64 = @as(u64, 1) << @intCast(id & 63);
        if ((self.seen[word] & bit) != 0) return;
        self.seen[word] |= bit;
        self.hits += 1;
        var idx: usize = @as(usize, gen.feat_off[id]) * 2;
        const end: usize = @as(usize, gen.feat_off[id + 1]) * 2;
        while (idx < end) : (idx += 2) {
            self.scores[gen.entries[idx]] += @as(i32, @as(i8, @bitCast(gen.entries[idx + 1])));
        }
    }

    fn addKey(self: *Scorer, k: []const u8) void {
        self.addHash(fnv32Feed(fnv32_offset, k));
    }

    fn addPrefixed(self: *Scorer, pfx: []const u8, val: []const u8) void {
        self.addHash(fnv32Feed(fnv32Feed(fnv32_offset, pfx), val));
    }

    fn addPrefixedSuffix(self: *Scorer, pfx: []const u8, val: []const u8, suf: []const u8) void {
        self.addHash(fnv32Feed(fnv32Feed(fnv32Feed(fnv32_offset, pfx), val), suf));
    }

    fn addLW2(self: *Scorer, w1: []const u8, w2: []const u8) void {
        var h = fnv32Feed(fnv32Feed(fnv32_offset, "LW2:"), w1);
        h = (h ^ ' ') *% fnv32_prime;
        self.addHash(fnv32Feed(h, w2));
    }
};

fn scoreDetect(b: []const u8, s: *Scorer) void {
    const n = b.len;
    var ts: usize = 0;
    while (ts < n and isASCIIWS(b[ts])) : (ts += 1) {}
    var te: usize = n;
    while (te > ts and isASCIIWS(b[te - 1])) : (te -= 1) {}
    if (ts >= te) return;

    const first_b = b[ts];
    const last_b = b[te - 1];
    if (first_b == '{' and last_b == '}') {
        s.addKey("F:wrap_brace");
    } else if (first_b == '[' and last_b == ']') {
        s.addKey("F:wrap_bracket");
    } else if (first_b == '<' and last_b == '>') {
        s.addKey("F:wrap_angle");
    }
    if (ts + 4 <= n and std.mem.eql(u8, b[ts .. ts + 4], "---\n") and containsBytes(b[ts + 4 ..], "\n---")) {
        s.addKey("F:frontmatter");
    }

    var i: usize = 0;
    var non_empty_lines: usize = 0;
    var semi_eol_lines: usize = 0;
    var colon_eol_lines: usize = 0;
    var brace_eol_lines: usize = 0;
    var tab_indent_lines: usize = 0;
    var key_colon_lines: usize = 0;
    var key_eq_lines: usize = 0;
    var dot_key_eq_lines: usize = 0;
    var digit_bol_lines: usize = 0;
    var col0_pm_lines: usize = 0;
    var bracket_lines: usize = 0;
    var quoted_colon_hits: usize = 0;
    var brace_count: usize = 0;
    var brace_depth: usize = 0;
    var max_brace_depth: usize = 0;
    var punct_chars: usize = 0;
    var alpha_chars: usize = 0;
    var non_ascii_bytes: usize = 0;
    var non_ws_chars: usize = 0;
    var word_count: usize = 0;
    var lower_word_count: usize = 0;
    var upper_word_count: usize = 0;
    var camel_word_count: usize = 0;
    var snake_word_count: usize = 0;
    var prose_punct_hits: usize = 0;
    var ts_hits: usize = 0;
    var dotted_quad_hits: usize = 0;
    var upper_tags: usize = 0;
    var close_tags: usize = 0;
    var at_line_start = true;

    while (i < n) {
        var c = b[i];

        if (at_line_start) {
            const line_start_pos = i;
            if (c == '\t') tab_indent_lines += 1;
            while (i < n and (b[i] == ' ' or b[i] == '\t')) : (i += 1) {}
            if (i >= n) break;
            if (b[i] == '\n' or b[i] == '\r') {
                i += 1;
                continue;
            }
            at_line_start = false;
            non_empty_lines += 1;

            const le = if (std.mem.indexOfScalar(u8, b[i..], '\n')) |nl| i + nl else n;
            var rle = le;
            while (rle > i and (b[rle - 1] == ' ' or b[rle - 1] == '\t' or b[rle - 1] == '\r')) : (rle -= 1) {}
            if (rle > i) {
                switch (b[rle - 1]) {
                    ';' => semi_eol_lines += 1,
                    ':' => colon_eol_lines += 1,
                    '{', '}' => brace_eol_lines += 1,
                    else => {},
                }
            }

            const c0 = b[i];
            if (isDigit(c0)) {
                digit_bol_lines += 1;
            } else if (isIdentStart(c0)) {
                var j = i + 1;
                while (j < le and isIdentCont(b[j])) : (j += 1) {}
                if (j - i <= 24) {
                    const lw = b[i..j];
                    s.addPrefixed("LW:", lw);
                    var k = j;
                    var has_dot = false;
                    while (k < le and (b[k] == '-' or b[k] == '.')) {
                        if (b[k] == '.') has_dot = true;
                        k += 1;
                        while (k < le and isIdentCont(b[k])) : (k += 1) {}
                    }
                    var ks = k;
                    while (ks < le and (b[ks] == ' ' or b[ks] == '\t')) : (ks += 1) {}
                    if (ks < le and b[ks] == ':' and (ks + 1 == le or b[ks + 1] == ' ' or b[ks + 1] == '\t' or b[ks + 1] == '\r')) {
                        key_colon_lines += 1;
                    } else if (ks < le and b[ks] == '=' and (ks + 1 == le or b[ks + 1] != '=')) {
                        key_eq_lines += 1;
                        if (has_dot) dot_key_eq_lines += 1;
                    }
                    if (j - i <= 14) {
                        var k2 = j;
                        while (k2 < le and (b[k2] == ' ' or b[k2] == '\t')) : (k2 += 1) {}
                        if (k2 > j and k2 < le) {
                            const c2 = b[k2];
                            if (isIdentStart(c2)) {
                                var k3 = k2 + 1;
                                while (k3 < le and isIdentCont(b[k3])) : (k3 += 1) {}
                                if (k3 - k2 <= 14) s.addLW2(lw, b[k2..k3]);
                            } else if (c2 == '"') {
                                s.addLW2(lw, "\"");
                            } else if (c2 == '{') {
                                s.addLW2(lw, "{");
                            }
                        }
                    }
                }
            } else if (c0 >= 33 and c0 < 128) {
                if (c0 == '[' and rle - i >= 3 and b[rle - 1] == ']') {
                    const inner = b[i + 1 .. rle - 1];
                    if (std.mem.indexOfScalar(u8, inner, ',') == null and
                        std.mem.indexOfScalar(u8, inner, '"') == null and
                        std.mem.indexOfScalar(u8, inner, '{') == null)
                    {
                        bracket_lines += 1;
                    }
                }
                var j = i;
                while (j < le and j - i < 3 and b[j] >= 33 and b[j] < 128 and !isIdentCont(b[j])) : (j += 1) {}
                if (j > i) {
                    if (j < rle and (b[j] == ' ' or b[j] == '\t')) {
                        s.addPrefixedSuffix("LP:", b[i..j], " ");
                    } else {
                        s.addPrefixed("LP:", b[i..j]);
                    }
                    if (i == line_start_pos and j - i == 1 and
                        (c0 == '+' or (c0 == '-' and (j >= rle or b[j] != ' ' or (j + 1 < rle and b[j + 1] == ' ')))))
                    {
                        col0_pm_lines += 1;
                    }
                }
            }
            c = b[i];
        }

        if (c == '\n') {
            at_line_start = true;
            i += 1;
            continue;
        }
        if (c == ' ' or c == '\t' or c == '\r') {
            i += 1;
            continue;
        }

        non_ws_chars += 1;

        if (c >= 128) {
            var j = i + 1;
            while (j < n and b[j] >= 128) : (j += 1) {}
            const run = j - i;
            non_ascii_bytes += run;
            non_ws_chars += run - 1;
            i = j;
            continue;
        }

        if (isIdentStart(c)) {
            var j = i + 1;
            var has_upper = c >= 'A' and c <= 'Z';
            var has_lower = c >= 'a' and c <= 'z';
            var has_under = c == '_';
            while (j < n and isIdentCont(b[j])) : (j += 1) {
                const cj = b[j];
                if (cj >= 'A' and cj <= 'Z') {
                    has_upper = true;
                } else if (cj >= 'a' and cj <= 'z') {
                    has_lower = true;
                } else if (cj == '_') {
                    has_under = true;
                }
            }
            const wlen = j - i;
            alpha_chars += wlen;
            non_ws_chars += wlen - 1;
            word_count += 1;
            if (has_lower and !has_upper and !has_under) lower_word_count += 1;
            if (has_upper and has_lower) camel_word_count += 1;
            if (has_upper and !has_lower and wlen >= 2) upper_word_count += 1;
            if (has_under and wlen >= 3) snake_word_count += 1;

            if (wlen <= 24) {
                const w = b[i..j];
                s.addPrefixed("W:", w);
                if (i > 0) {
                    if (b[i - 1] == '.' and (i < 2 or b[i - 2] != '.')) {
                        s.addPrefixed("WB:.", w);
                    } else if (i >= 2 and b[i - 1] == ':' and b[i - 2] == ':') {
                        s.addPrefixed("WB:::", w);
                    } else {
                        var p = i;
                        while (p > 0 and (b[p - 1] == ' ' or b[p - 1] == '\t' or b[p - 1] == '&' or b[p - 1] == '*' or b[p - 1] == '?')) : (p -= 1) {}
                        if (p > 0) {
                            if (b[p - 1] == ':' and (p < 2 or b[p - 2] != ':')) {
                                var q = p - 1;
                                while (q > 0 and (b[q - 1] == ' ' or b[q - 1] == '\t')) : (q -= 1) {}
                                var ok = true;
                                if (q > 0 and isDigit(b[q - 1])) {
                                    while (q > 0 and isDigit(b[q - 1])) : (q -= 1) {}
                                    if (q == 0 or !isIdentStart(b[q - 1])) ok = false;
                                }
                                if (ok) s.addPrefixed("WB::", w);
                            } else if (p >= 2 and b[p - 1] == '>' and b[p - 2] == '-') {
                                s.addPrefixed("WB:->", w);
                            }
                        }
                    }
                }
                if (j < n) {
                    const nx = b[j];
                    if (nx == '!') {
                        s.addPrefixedSuffix("WA:", w, "!");
                    } else if (nx == ':') {
                        if (j + 1 < n and b[j + 1] == ':') {
                            s.addPrefixedSuffix("WA:", w, "::");
                        } else {
                            s.addPrefixedSuffix("WA:", w, ":");
                        }
                    } else if (nx == '(') {
                        s.addPrefixedSuffix("WA:", w, "(");
                    } else if (nx == '.' and j + 1 < n and isAlpha(b[j + 1])) {
                        s.addPrefixedSuffix("WA:", w, ".");
                    } else if (nx == '=' and (j + 1 >= n or b[j + 1] != '=')) {
                        s.addPrefixedSuffix("WA:", w, "=");
                    } else if (nx == '<' and j + 1 < n and isAlpha(b[j + 1])) {
                        s.addPrefixedSuffix("WA:", w, "<");
                    } else if ((nx == '"' or nx == '\'') and wlen == 1) {
                        s.addPrefixedSuffix("WA:", w, "\"");
                    } else if (nx == '-' and j + 1 < n and b[j + 1] == '>') {
                        s.addPrefixedSuffix("WA:", w, "->");
                    } else if (nx == '-' and j + 1 < n and isAlpha(b[j + 1]) and wlen <= 6) {
                        s.addPrefixedSuffix("WA:", w, "-");
                    }
                }
            }
            i = j;
            continue;
        }

        if (isDigit(c)) {
            var j = i + 1;
            var dots: usize = 0;
            while (j < n and (isDigit(b[j]) or b[j] == '.' or b[j] == '_' or b[j] == 'x' or b[j] == 'X')) : (j += 1) {
                if (b[j] == '.') dots += 1;
            }
            if (dots == 3 and j - i <= 15) dotted_quad_hits += 1;
            if (j - i == 4 and i + 9 < n and (b[i + 4] == '-' or b[i + 4] == '/' or b[i + 4] == '.') and isDigit(b[i + 5]) and isDigit(b[i + 6]) and b[i + 7] == b[i + 4]) {
                ts_hits += 1;
            } else if (j - i == 2 and i + 7 < n and b[i + 2] == ':' and isDigit(b[i + 3]) and isDigit(b[i + 4]) and b[i + 5] == ':') {
                ts_hits += 1;
            } else if (j - i == 6 and i + 12 < n and b[i + 6] == ' ' and isDigit(b[i + 7]) and isDigit(b[i + 8]) and isDigit(b[i + 12])) {
                ts_hits += 1;
            }
            non_ws_chars += j - i - 1;
            i = j;
            continue;
        }

        if (c == '"' or c == '\'') {
            const q = c;
            punct_chars += 1;
            if (i + 2 < n and b[i + 1] == q and b[i + 2] == q) {
                s.addPrefixed("S:", b[i .. i + 3]);
                i += 3;
                continue;
            }
            s.addPrefixed("S:", b[i .. i + 1]);
            if (q == '\'' and i > 0 and (b[i - 1] == '<' or b[i - 1] == '&') and i + 1 < n and isIdentStart(b[i + 1])) {
                var k = i + 2;
                while (k < n and isIdentCont(b[k])) : (k += 1) {}
                if (k >= n or b[k] != '\'') {
                    i += 1;
                    continue;
                }
            }
            var j = i + 1;
            while (j < n and j - i < 80 and b[j] != q and b[j] != '\n') {
                if (b[j] == '\\' and j + 1 < n) {
                    j += 2;
                    continue;
                }
                j += 1;
            }
            if (j < n and b[j] == q) {
                var k = j + 1;
                while (k < n and (b[k] == ' ' or b[k] == '\t')) : (k += 1) {}
                if (k < n and b[k] == ':') quoted_colon_hits += 1;
                i = j + 1;
                continue;
            }
            i += 1;
            continue;
        }

        punct_chars += 1;
        if (c == '{') {
            brace_count += 1;
            brace_depth += 1;
            if (brace_depth > max_brace_depth) max_brace_depth = brace_depth;
        } else if (c == '}') {
            brace_count += 1;
            if (brace_depth > 0) brace_depth -= 1;
        }
        if ((c == '.' or c == ',') and i + 1 < n and b[i + 1] == ' ') prose_punct_hits += 1;

        if ((c == '@' or c == '$' or c == '#' or c == '\\' or c == ':' or c == '%') and i + 1 < n) {
            const nx = b[i + 1];
            if (isAlpha(nx) or nx == '_') {
                var j = i + 2;
                while (j < n and (isIdentCont(b[j]) or ((c == '@' or c == '#' or c == '$') and b[j] == '-'))) : (j += 1) {}
                if (j - i <= 24) {
                    s.addPrefixed("P:", b[i..j]);
                    s.addPrefixed("S:", b[i .. i + 1]);
                    i = j;
                    continue;
                }
            }
        }

        if (c == '<' and i + 1 < n) {
            const nx = b[i + 1];
            if (nx == '/' and i + 2 < n and isAlpha(b[i + 2])) {
                close_tags += 1;
                s.addKey("S:</");
                i += 2;
                continue;
            } else if (isAlpha(nx)) {
                var j = i + 1;
                while (j < n and (isIdentCont(b[j]) or b[j] == '-' or b[j] == ':')) : (j += 1) {}
                if (j < n and (b[j] == ' ' or b[j] == '\t' or b[j] == '\n' or b[j] == '\r' or b[j] == '>' or b[j] == '/')) {
                    const tag = b[i + 1 .. j];
                    if (nx >= 'A' and nx <= 'Z') upper_tags += 1;
                    if (tag.len <= 20) {
                        s.addPrefixed("T:", tag);
                        if (std.mem.indexOfScalar(u8, tag, ':')) |col| {
                            if (col > 0) s.addPrefixed("T:", tag[0 .. col + 1]);
                        }
                    }
                }
            }
        }

        var j = i + 1;
        while (j < n and j - i < 3 and b[j] >= 33 and b[j] < 128 and !isIdentCont(b[j]) and b[j] != '"' and b[j] != '\'') : (j += 1) {
            const ch = b[j];
            if ((ch == '@' or ch == '$' or ch == '#' or ch == '\\' or ch == '%') and ch != c and j + 1 < n and (isAlpha(b[j + 1]) or b[j + 1] == '_')) break;
        }
        if (c >= 33 and c < 128) {
            const sym = b[i..j];
            if (!std.mem.eql(u8, sym, "*/")) s.addPrefixed("S:", sym);
            if (sym.len == 3 and !(sym[0] == sym[1] and sym[1] == sym[2])) s.addPrefixed("S:", sym[0..2]);
            if (sym.len >= 2 and sym[0] != sym[1] and isDelim(sym[0])) s.addPrefixed("S:", sym[0..1]);
        }
        non_ws_chars += j - i - 1;
        i = j;
    }

    if (non_empty_lines <= 1) {
        s.addKey("F:single_line");
    } else if (non_empty_lines <= 4) {
        s.addKey("F:few_lines");
    }
    if (non_empty_lines > 0) {
        const nel: f64 = @floatFromInt(non_empty_lines);
        if (semi_eol_lines >= 2 or @as(f64, @floatFromInt(semi_eol_lines)) / nel >= 0.35) s.addKey("F:semi_eol");
        if (colon_eol_lines >= 2 or @as(f64, @floatFromInt(colon_eol_lines)) / nel >= 0.25) s.addKey("F:colon_eol");
        if (brace_eol_lines >= 2) s.addKey("F:brace_eol");
        if (tab_indent_lines >= 2) s.addKey("F:tab_indent");
        if (col0_pm_lines >= 1) s.addKey("F:col0_pm");
        if (col0_pm_lines >= 3) s.addKey("F:col0_pm_many");
        if (key_colon_lines >= 2 or (non_empty_lines <= 5 and key_colon_lines >= 1)) s.addKey("F:key_colon");
        if (key_eq_lines >= 2 or (non_empty_lines <= 5 and key_eq_lines >= 1)) s.addKey("F:key_eq");
        if (dot_key_eq_lines >= 2 or (non_empty_lines <= 5 and dot_key_eq_lines >= 1)) s.addKey("F:dot_key_eq");
        if (digit_bol_lines >= 2) s.addKey("F:digit_bol");
        if (digit_bol_lines >= 2 and @as(f64, @floatFromInt(digit_bol_lines)) / nel >= 0.5) s.addKey("F:digit_bol_most");
    }

    if (bracket_lines >= 1) s.addKey("F:bracket_line");
    if (quoted_colon_hits >= 1) s.addKey("F:quoted_colon");
    if (quoted_colon_hits >= 3) s.addKey("F:quoted_colon_many");
    if (brace_count == 0) {
        s.addKey("F:no_braces");
    } else if (brace_count >= 4) {
        s.addKey("F:many_braces");
    }
    if (max_brace_depth >= 2) s.addKey("F:brace_depth_2");
    if (max_brace_depth >= 3) s.addKey("F:brace_depth_3");
    if (ts_hits >= 1) s.addKey("F:timestamp");
    if (ts_hits >= 3) s.addKey("F:timestamp_many");
    if (dotted_quad_hits >= 1) s.addKey("F:dotted_quad");
    if (upper_tags >= 1) s.addKey("F:upper_tag");
    if (close_tags >= 1) s.addKey("F:close_tag");

    if (non_ws_chars > 0) {
        const nws: f64 = @floatFromInt(non_ws_chars);
        const punct_ratio = @as(f64, @floatFromInt(punct_chars)) / nws;
        const text_ratio = @as(f64, @floatFromInt(alpha_chars + non_ascii_bytes)) / nws;
        if (punct_ratio < 0.06) {
            s.addKey("F:punct_very_low");
        } else if (punct_ratio < 0.14) {
            s.addKey("F:punct_low");
        } else if (punct_ratio > 0.30) {
            s.addKey("F:punct_high");
        }
        if (text_ratio > 0.78 and punct_ratio < 0.08 and (prose_punct_hits >= 2 or non_ascii_bytes >= 12)) {
            s.addKey("F:prose_like");
        }
        if (word_count >= 4 and
            @as(f64, @floatFromInt(lower_word_count)) / @as(f64, @floatFromInt(word_count)) >= 0.65 and
            punct_ratio < 0.08 and brace_count == 0)
        {
            s.addKey("F:prose_sentence");
        }
    }
    if (word_count >= 5) {
        const wc: f64 = @floatFromInt(word_count);
        if (@as(f64, @floatFromInt(camel_word_count)) / wc >= 0.20) s.addKey("F:camel_case");
        if (@as(f64, @floatFromInt(snake_word_count)) / wc >= 0.20) s.addKey("F:snake_case");
        if (@as(f64, @floatFromInt(upper_word_count)) / wc >= 0.25) s.addKey("F:upper_words");
    }
}

fn detectImpl(src_in: []const u8, reg: ?*const engine.Registry) [:0]const u8 {
    const b = src_in[0..@min(src_in.len, gen.max_bytes)];
    if (checkFastPrefix(b)) |fast| {
        if (reg == null or std.mem.eql(u8, fast, "plain") or reg.?.lookup(fast) != null) {
            return fast;
        }
    }

    var scorer: Scorer = .{};
    scoreDetect(b, &scorer);

    const mul: i64 = if (scorer.hits > 0)
        isqrt64(@as(i64, @intCast(scorer.hits)) * 256)
    else
        16;

    var best_idx: ?usize = null;
    var best_val: i64 = 0;
    for (0..gen.lang_count) |c| {
        const name = gen.lang_names[c];
        if (reg) |r| {
            if (!std.mem.eql(u8, name, "plain") and r.lookup(name) == null) continue;
        }
        const val: i64 = @as(i64, scorer.scores[c]) * 256 + @as(i64, gen.lang_bias[c]) * mul;
        if (best_idx == null or val > best_val) {
            best_idx = c;
            best_val = val;
        }
    }
    return if (best_idx) |idx| gen.lang_names[idx] else "plain";
}

/// Guesses the canonical language name for src using O(1) prefix inspection
/// and a zero-allocation sparse int8 linear model. Returns "plain" for prose.
pub fn detect(src_in: []const u8) [:0]const u8 {
    return detectImpl(src_in, null);
}

/// Guesses the canonical language name for src restricted to grammars
/// registered in reg (plus "plain").
pub fn detectIn(src_in: []const u8, reg: *const engine.Registry) [:0]const u8 {
    return detectImpl(src_in, reg);
}

test "detect score parity against python reference" {
    const alloc = std.testing.allocator;
    const io = std.testing.io;
    const bytes = try std.Io.Dir.cwd().readFileAlloc(io, "fixtures/detect_parity.json", alloc, .unlimited);
    defer alloc.free(bytes);

    const TopEntry = struct { lang: []const u8, score: i32 };
    const Case = struct {
        name: []const u8,
        src: []const u8,
        hits: usize,
        top: []const TopEntry,
    };

    const parsed = try std.json.parseFromSlice([]const Case, alloc, bytes, .{
        .ignore_unknown_fields = true,
    });
    defer parsed.deinit();

    for (parsed.value) |tc| {
        var scorer: Scorer = .{};
        scoreDetect(tc.src[0..@min(tc.src.len, gen.max_bytes)], &scorer);
        try std.testing.expectEqual(tc.hits, scorer.hits);
        for (tc.top) |want| {
            var idx: ?usize = null;
            for (gen.lang_names, 0..) |name, i| {
                if (std.mem.eql(u8, name, want.lang)) {
                    idx = i;
                    break;
                }
            }
            try std.testing.expect(idx != null);
            try std.testing.expectEqual(want.score, scorer.scores[idx.?]);
        }
        try std.testing.expectEqualStrings(tc.top[0].lang, detect(tc.src));
    }
}
