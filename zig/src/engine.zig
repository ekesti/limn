const std = @import("std");
const tok = @import("token.zig");
const engine_ns = @This();

pub const Token = tok.Token;
pub const TokenKind = tok.TokenKind;

const max_embed_depth: usize = 16;
const sink_buf_size: usize = 256;
pub const max_cp_stack: usize = 16;
const custom_mode_plus_one: u8 = 0xff;
pub const max_cp_embeds: usize = 4;
pub const max_frame_stack: usize = 6;
pub const max_close_delim: usize = 32;
pub const max_embed_lang: usize = 24;

pub const CloseCond = struct {
    tag: u8 = 0, // 0=none, 1=until, 2=line_delim
    a: u8 = 0, // until: close_str_idx; line_delim(fence): cap_ch
    b: u8 = 0, // until: after_mask_idx; line_delim(fence): cap_len
    max_lead: u8 = 0, // line_delim(fence): max_lead
    flags: u8 = 0, // until: flags; line_delim: PatLineCloseFlag
    close_kind: TokenKind = .plain, // line_delim: closing delimiter kind
    delim_len: u8 = 0,
    delim: [max_close_delim]u8 = @splat(0),

    pub fn eql(self: CloseCond, other: CloseCond) bool {
        if (self.tag != other.tag or self.a != other.a or self.b != other.b or
            self.max_lead != other.max_lead or self.flags != other.flags or
            self.close_kind != other.close_kind or self.delim_len != other.delim_len)
        {
            return false;
        }
        return std.mem.eql(u8, self.delim[0..self.delim_len], other.delim[0..other.delim_len]);
    }
};

pub const EmbedTarget = struct {
    tag: u8 = 0, // 1=direct, 2=lookup, 3=self_mode
    idx: u8 = 0, // embed_idx or start_mode
    fallback: TokenKind = .plain,
    lang_len: u8 = 0,
    lang: [max_embed_lang]u8 = @splat(0),

    pub fn eql(self: EmbedTarget, other: EmbedTarget) bool {
        if (self.tag != other.tag or self.idx != other.idx or
            self.fallback != other.fallback or self.lang_len != other.lang_len)
        {
            return false;
        }
        return std.mem.eql(u8, self.lang[0..self.lang_len], other.lang[0..other.lang_len]);
    }
};

pub const EmbedFrame = struct {
    outer_mode: u8 = 0,
    outer_sp: u8 = 0,
    outer_stack: [max_frame_stack]u8 = @splat(0),
    close: CloseCond = .{},
    target: EmbedTarget = .{},

    pub fn eql(self: EmbedFrame, other: EmbedFrame) bool {
        if (self.outer_mode != other.outer_mode or self.outer_sp != other.outer_sp) return false;
        if (!std.mem.eql(u8, self.outer_stack[0..self.outer_sp], other.outer_stack[0..other.outer_sp])) return false;
        return self.close.eql(other.close) and self.target.eql(other.target);
    }
};

/// Opaque, value-type scanner state captured at a safe line start.
/// Requires no allocator and supports cheap copy and equality checks.
pub const Checkpoint = struct {
    mode_plus_one: u8 = 0,
    sp: u8 = 0,
    stack: [max_cp_stack]u8 = @splat(0),
    embed_len: u8 = 0,
    embeds: [max_cp_embeds]EmbedFrame = @splat(EmbedFrame{}),

    /// Initial scanner state at the start of a document (offset 0).
    pub const initial: Checkpoint = .{};

    /// Reports whether this is the initial start-of-document checkpoint.
    pub fn isInitial(self: Checkpoint) bool {
        return self.mode_plus_one == 0 and self.embed_len == 0;
    }

    /// Reports whether self and other represent the same scanner state.
    pub fn eql(self: Checkpoint, other: Checkpoint) bool {
        if (self.mode_plus_one != other.mode_plus_one or
            self.sp != other.sp or
            self.embed_len != other.embed_len)
        {
            return false;
        }
        if (!std.mem.eql(u8, self.stack[0..self.sp], other.stack[0..other.sp])) return false;
        var k: usize = 0;
        while (k < self.embed_len) : (k += 1) {
            if (!self.embeds[k].eql(other.embeds[k])) return false;
        }
        return true;
    }

    pub fn fromVM(start_mode: u8, mode: u8, stack: []const u8, embeds: []const EmbedFrame) Checkpoint {
        if (embeds.len == 0 and stack.len == 0 and mode == start_mode) {
            return .initial;
        }
        var cp: Checkpoint = .{
            .mode_plus_one = mode + 1,
            .sp = @intCast(stack.len),
            .embed_len = @intCast(embeds.len),
        };
        if (stack.len > 0) @memcpy(cp.stack[0..stack.len], stack);
        if (embeds.len > 0) @memcpy(cp.embeds[0..embeds.len], embeds);
        return cp;
    }

    /// Maximum custom scanner state byte length supported by `Emitter.checkpoint`.
    pub const max_custom_state_len: usize = max_cp_stack;

    fn fromCustom(state: []const u8) Checkpoint {
        if (state.len == 0) return .initial;
        var cp: Checkpoint = .{
            .mode_plus_one = custom_mode_plus_one,
            .sp = @intCast(state.len),
        };
        @memcpy(cp.stack[0..state.len], state);
        return cp;
    }

    pub fn customState(self: *const Checkpoint) []const u8 {
        if (self.mode_plus_one != custom_mode_plus_one) return &.{};
        return self.stack[0..self.sp];
    }

    pub fn leafMode(self: *const Checkpoint, default_start: u8) u8 {
        if (self.mode_plus_one == 0 or self.mode_plus_one == custom_mode_plus_one) return default_start;
        return self.mode_plus_one - 1;
    }

    pub fn leafStack(self: *const Checkpoint) []const u8 {
        if (self.mode_plus_one == custom_mode_plus_one) return &.{};
        return self.stack[0..self.sp];
    }
};

pub const ScanFn = *const fn (src: []const u8, e: *Emitter) void;

/// Immutable language grammar pairing a canonical name, aliases, and scanner function.
pub const Grammar = struct {
    name: []const u8,
    aliases: []const []const u8 = &.{},
    scan: ScanFn,

    pub fn init(name: []const u8, scan: ScanFn, aliases: []const []const u8) Grammar {
        return .{ .name = name, .aliases = aliases, .scan = scan };
    }
};

fn hashNameLower(name: []const u8) u32 {
    var h: u32 = 0x811c_9dc5;
    for (name) |b| {
        h ^= std.ascii.toLower(b);
        h *%= 0x0100_0193;
    }
    return h ^ (h >> 15);
}

fn tableSizeFor(count: usize) usize {
    var size: usize = 16;
    while (size < count * 5 / 2) size <<= 1;
    return size;
}

fn sortNames(items: [][]const u8) void {
    std.mem.sort([]const u8, items, {}, struct {
        fn lt(_: void, a: []const u8, b: []const u8) bool {
            return std.mem.order(u8, a, b) == .lt;
        }
    }.lt);
}

/// Immutable lookup table of Grammars by canonical name and alias.
pub const Registry = struct {
    pub const Slot = struct {
        key: []const u8 = "",
        grammar_idx: u16 = 0xffff,
    };

    grammars: []const Grammar,
    slots: []const Slot,
    canon_names: []const []const u8,
    allocator: ?std.mem.Allocator = null,
    owned_strings: []const []const u8 = &.{},

    pub fn deinit(self: Registry) void {
        if (self.allocator) |alloc| {
            for (self.owned_strings) |s| alloc.free(s);
            if (self.owned_strings.len > 0) alloc.free(self.owned_strings);
            if (self.grammars.len > 0) alloc.free(self.grammars);
            if (self.slots.len > 0) alloc.free(self.slots);
            if (self.canon_names.len > 0) alloc.free(self.canon_names);
        }
    }

    /// Builds an immutable Registry in comptime .rodata with zero runtime init.
    pub fn initComptime(comptime input_grammars: []const Grammar) Registry {
        @setEvalBranchQuota(500_000);

        var deduped: []const Grammar = &.{};
        for (input_grammars) |g| {
            if (g.name.len == 0) continue;
            var found_idx: ?usize = null;
            for (deduped, 0..) |dg, idx| {
                if (std.ascii.eqlIgnoreCase(dg.name, g.name)) {
                    found_idx = idx;
                    break;
                }
            }
            if (found_idx) |fi| {
                var next: [deduped.len]Grammar = undefined;
                for (deduped, 0..) |dg, idx| {
                    next[idx] = if (idx == fi) g else dg;
                }
                const frozen = next;
                deduped = &frozen;
            } else {
                deduped = deduped ++ &[_]Grammar{g};
            }
        }

        const Entry = struct { key: []const u8, idx: u16 };
        var entries: []const Entry = &.{};
        for (deduped, 0..) |g, gi| {
            entries = entries ++ &[_]Entry{.{ .key = g.name, .idx = @intCast(gi) }};
            for (g.aliases) |a| {
                if (a.len > 0) {
                    entries = entries ++ &[_]Entry{.{ .key = a, .idx = @intCast(gi) }};
                }
            }
        }

        const size = tableSizeFor(entries.len);
        const mask = size - 1;
        var slots_arr: [size]Slot = @splat(Slot{});
        for (entries) |entry| {
            var idx = @as(usize, hashNameLower(entry.key)) & mask;
            while (slots_arr[idx].grammar_idx != 0xffff) {
                if (std.ascii.eqlIgnoreCase(slots_arr[idx].key, entry.key)) break;
                idx = (idx + 1) & mask;
            }
            slots_arr[idx] = .{ .key = entry.key, .grammar_idx = entry.idx };
        }

        var names_arr: [deduped.len][]const u8 = undefined;
        for (deduped, 0..) |g, i| names_arr[i] = g.name;
        sortNames(&names_arr);

        const frozen_slots = slots_arr;
        const frozen_names = names_arr;
        return .{
            .grammars = deduped,
            .slots = &frozen_slots,
            .canon_names = &frozen_names,
            .allocator = null,
        };
    }

    /// Builds a runtime Registry using allocator.
    pub fn init(allocator: std.mem.Allocator, input_grammars: []const Grammar) !Registry {
        var list: std.ArrayList(Grammar) = .empty;
        errdefer list.deinit(allocator);
        var owned_strs: std.ArrayList([]const u8) = .empty;
        errdefer {
            for (owned_strs.items) |s| allocator.free(s);
            owned_strs.deinit(allocator);
        }

        for (input_grammars) |g| {
            if (g.name.len == 0) continue;
            const canon = try std.ascii.allocLowerString(allocator, g.name);
            try owned_strs.append(allocator, canon);

            var g_copy = g;
            g_copy.name = canon;

            var replaced = false;
            for (list.items) |*existing| {
                if (std.mem.eql(u8, existing.name, canon)) {
                    existing.* = g_copy;
                    replaced = true;
                    break;
                }
            }
            if (!replaced) {
                try list.append(allocator, g_copy);
            }
        }

        const Entry = struct { key: []const u8, idx: u16 };
        var entries: std.ArrayList(Entry) = .empty;
        defer entries.deinit(allocator);

        for (list.items, 0..) |g, gi| {
            try entries.append(allocator, .{ .key = g.name, .idx = @intCast(gi) });
            for (g.aliases) |a| {
                if (a.len == 0) continue;
                const low = try std.ascii.allocLowerString(allocator, a);
                try owned_strs.append(allocator, low);
                try entries.append(allocator, .{ .key = low, .idx = @intCast(gi) });
            }
        }

        const size = tableSizeFor(entries.items.len);
        const mask = size - 1;
        const slots = try allocator.alloc(Slot, size);
        errdefer allocator.free(slots);
        @memset(slots, Slot{});

        for (entries.items) |entry| {
            var idx = @as(usize, hashNameLower(entry.key)) & mask;
            while (slots[idx].grammar_idx != 0xffff) {
                if (std.mem.eql(u8, slots[idx].key, entry.key)) break;
                idx = (idx + 1) & mask;
            }
            slots[idx] = .{ .key = entry.key, .grammar_idx = entry.idx };
        }

        const cnames = try allocator.alloc([]const u8, list.items.len);
        errdefer allocator.free(cnames);
        for (list.items, 0..) |g, i| cnames[i] = g.name;
        sortNames(cnames);

        const grams_slice = try list.toOwnedSlice(allocator);
        errdefer allocator.free(grams_slice);
        const strs_slice = try owned_strs.toOwnedSlice(allocator);

        return .{
            .grammars = grams_slice,
            .slots = slots,
            .canon_names = cnames,
            .allocator = allocator,
            .owned_strings = strs_slice,
        };
    }

    /// Returns a new Registry containing all grammars from self plus extra (overriding on conflict).
    pub fn with(self: *const Registry, allocator: std.mem.Allocator, extra: []const Grammar) !Registry {
        const merged = try allocator.alloc(Grammar, self.grammars.len + extra.len);
        defer allocator.free(merged);
        @memcpy(merged[0..self.grammars.len], self.grammars);
        @memcpy(merged[self.grammars.len..], extra);
        return Registry.init(allocator, merged);
    }

    /// Looks up a Grammar by canonical name or alias (ASCII case-insensitive, zero-alloc).
    pub fn lookup(self: *const Registry, name: []const u8) ?*const Grammar {
        if (name.len == 0 or self.slots.len == 0) return null;
        const mask = self.slots.len - 1;
        var idx = @as(usize, hashNameLower(name)) & mask;
        while (true) {
            const slot = self.slots[idx];
            if (slot.grammar_idx == 0xffff) return null;
            if (std.ascii.eqlIgnoreCase(slot.key, name)) {
                return &self.grammars[slot.grammar_idx];
            }
            idx = (idx + 1) & mask;
        }
    }

    pub fn names(self: *const Registry) []const []const u8 {
        return self.canon_names;
    }

    pub fn eachToken(self: *const Registry, src: []const u8, lang_name: []const u8, ctx: anytype, comptime cb: fn (@TypeOf(ctx), Token) void) void {
        engine_ns.eachToken(src, self.lookup(lang_name), self, ctx, cb);
    }

    pub fn eachTokenWhile(self: *const Registry, src: []const u8, lang_name: []const u8, ctx: anytype, comptime cb: fn (@TypeOf(ctx), Token) bool) void {
        engine_ns.eachTokenWhile(src, self.lookup(lang_name), self, ctx, cb);
    }

    pub fn tokenizeInto(self: *const Registry, allocator: std.mem.Allocator, dst: *std.ArrayList(Token), src: []const u8, lang_name: []const u8) !void {
        try engine_ns.tokenizeInto(allocator, dst, src, self.lookup(lang_name), self);
    }

    pub fn tokenize(self: *const Registry, allocator: std.mem.Allocator, src: []const u8, lang_name: []const u8) ![]Token {
        return engine_ns.tokenize(allocator, src, self.lookup(lang_name), self);
    }

    pub fn scanFrom(
        self: *const Registry,
        tail: []const u8,
        base_offset: u32,
        checkpoint: Checkpoint,
        lang_name: []const u8,
        ctx: anytype,
        comptime on_token: fn (@TypeOf(ctx), Token) void,
        comptime on_checkpoint: ?fn (@TypeOf(ctx), u32, Checkpoint) bool,
    ) void {
        engine_ns.scanFrom(tail, base_offset, checkpoint, self.lookup(lang_name), self, ctx, on_token, on_checkpoint);
    }
};

const SinkHost = struct {
    ctx: *anyopaque,
    flush_fn: *const fn (ctx: *anyopaque, tokens: []const Token) bool,
    cp_fn: ?*const fn (ctx: *anyopaque, offset: u32, cp: Checkpoint) bool = null,
};

const SinkCore = struct {
    src_len: u32,
    last_end: u32 = 0,
    depth: usize = 0,
    default_kind: TokenKind = .plain,
    buf: [sink_buf_size]Token = undefined,
    n: usize = 0,
    stop: bool = false,
    cp_active: bool = false,
    cp_suppress: u16 = 0,
    has_last_cp: bool = false,
    last_cp_abs: u32 = 0,
    has_resume: bool = false,
    resume_cp: Checkpoint = .initial,
    resume_frame_idx: u8 = 0,
    active_embed_len: u8 = 0,
    active_embeds: [max_cp_embeds]EmbedFrame = @splat(EmbedFrame{}),

    inline fn emitAbs(self: *SinkCore, host: SinkHost, abs_start: u32, abs_end: u32, kind: TokenKind) void {
        var n = self.n;
        if (n >= sink_buf_size - 1) {
            if (self.flushKeepLast(host)) return;
            n = 1;
        }

        if (abs_start > self.last_end) {
            const def = self.default_kind;
            if (kind == def) {
                if (n > 0 and self.buf[n - 1].kind == def) {
                    self.buf[n - 1].end = abs_end;
                } else {
                    self.buf[n] = Token.init(self.last_end, abs_end, def);
                    n += 1;
                }
            } else {
                if (n > 0 and self.buf[n - 1].kind == def) {
                    self.buf[n - 1].end = abs_start;
                } else {
                    self.buf[n] = Token.init(self.last_end, abs_start, def);
                    n += 1;
                }
                self.buf[n] = Token.init(abs_start, abs_end, kind);
                n += 1;
            }
        } else if (n > 0 and self.buf[n - 1].kind == kind) {
            self.buf[n - 1].end = abs_end;
        } else {
            self.buf[n] = Token.init(abs_start, abs_end, kind);
            n += 1;
        }
        self.n = n;
        self.last_end = abs_end;
    }

    inline fn emitBound(self: *SinkCore, host: SinkHost, base: u32, limit: u32, start: usize, end: usize, kind: TokenKind) void {
        if (self.stop) return;
        const abs_start: u32 = @max(base + @as(u32, @intCast(start)), self.last_end);
        const abs_end: u32 = @min(base + @as(u32, @intCast(end)), limit);
        if (abs_start >= abs_end) return;
        self.emitAbs(host, abs_start, abs_end, kind);
    }

    inline fn emitVM(self: *SinkCore, host: SinkHost, base: u32, limit: u32, start: usize, end: usize, kind: TokenKind) void {
        if (self.stop) return;
        const abs_start: u32 = base + @as(u32, @intCast(start));
        const abs_end: u32 = base + @as(u32, @intCast(end));
        std.debug.assert(abs_start >= self.last_end and abs_start < abs_end and abs_end <= limit);
        self.emitAbs(host, abs_start, abs_end, kind);
    }

    fn fillGap(self: *SinkCore, host: SinkHost, up_to_raw: u32) void {
        const up_to = @min(up_to_raw, self.src_len);
        if (self.stop or up_to <= self.last_end) return;
        self.pushToken(host, Token.init(self.last_end, up_to, self.default_kind));
        self.last_end = up_to;
    }

    inline fn pushToken(self: *SinkCore, host: SinkHost, t: Token) void {
        if (self.n > 0 and self.buf[self.n - 1].kind == t.kind and self.buf[self.n - 1].end == t.start) {
            self.buf[self.n - 1].end = t.end;
            return;
        }
        if (self.n >= sink_buf_size and self.flushKeepLast(host)) return;
        self.buf[self.n] = t;
        self.n += 1;
    }

    fn flushKeepLast(self: *SinkCore, host: SinkHost) bool {
        @branchHint(.cold);
        if (self.n <= 1) return self.stop;
        const last = self.buf[self.n - 1];
        if (host.flush_fn(host.ctx, self.buf[0 .. self.n - 1])) {
            self.stop = true;
            self.n = 0;
            return true;
        }
        self.buf[0] = last;
        self.n = 1;
        return false;
    }

    fn flushAll(self: *SinkCore, host: SinkHost) void {
        if (!self.stop and self.n > 0) {
            if (host.flush_fn(host.ctx, self.buf[0..self.n])) {
                self.stop = true;
            }
        }
        self.n = 0;
    }

    fn finish(self: *SinkCore, host: SinkHost) void {
        if (!self.stop and self.last_end < self.src_len) {
            self.pushToken(host, Token.init(self.last_end, self.src_len, self.default_kind));
            self.last_end = self.src_len;
        }
        self.flushAll(host);
    }
};

/// Receives non-overlapping tokens from a grammar scanner and forwards them to the engine.
pub const Emitter = struct {
    core: *SinkCore,
    host: SinkHost,
    reg: ?*const Registry,
    base: u32,
    limit: u32,
    resumed: bool = false,
    embed_line_start: bool = false,

    pub fn stopped(self: *const Emitter) bool {
        return self.core.stop;
    }

    /// Reports whether the active top-level scan is collecting line-start checkpoints (inside scanFrom at depth 0).
    pub fn wantsCheckpoints(self: *const Emitter) bool {
        return self.core.depth == 0 and self.core.cp_active and self.core.cp_suppress == 0;
    }

    /// Returns the custom scanner state bytes carried by the Checkpoint passed to scanFrom.
    pub fn resumeState(self: *const Emitter) []const u8 {
        if (self.core.depth > 0 or !self.core.has_resume) return &.{};
        return self.core.resume_cp.customState();
    }

    /// Reports a resumable custom scanner state (up to `Checkpoint.max_custom_state_len` bytes)
    /// at `offset` relative to the current scanner slice (typically immediately after '\n').
    /// Must be called before emitting tokens at or past `offset` (calls behind already-emitted
    /// tokens are ignored). Returns false if the caller requested early termination.
    pub fn checkpoint(self: *Emitter, offset: usize, state: []const u8) bool {
        if (self.core.stop) return false;
        if (!self.wantsCheckpoints()) return true;
        if (state.len > max_cp_stack) return true;
        const max_rel: usize = self.limit - self.base;
        const rel = @min(offset, max_rel);
        const abs_pos = self.base + @as(u32, @intCast(rel));
        if (abs_pos < self.core.last_end) return true;
        self.core.fillGap(self.host, abs_pos);
        self.core.flushAll(self.host);
        if (self.core.stop) return false;
        const cp = Checkpoint.fromCustom(state);
        if (self.host.cp_fn) |cp_fn| {
            if (!cp_fn(self.host.ctx, abs_pos, cp)) {
                self.core.stop = true;
                return false;
            }
        }
        return true;
    }

    pub fn isResumed(self: *const Emitter) bool {
        return self.resumed;
    }

    pub fn checkpointsActive(self: *const Emitter) bool {
        return self.core.cp_active and self.core.cp_suppress == 0;
    }

    pub fn canPushEmbedFrame(self: *const Emitter) bool {
        return self.core.active_embed_len < max_cp_embeds;
    }

    pub fn takeResume(self: *Emitter) ?struct { cp: Checkpoint, frame_idx: u8 } {
        if (!self.core.has_resume or self.core.cp_suppress > 0) return null;
        self.core.has_resume = false;
        return .{ .cp = self.core.resume_cp, .frame_idx = self.core.resume_frame_idx };
    }

    pub fn setResume(self: *Emitter, cp: Checkpoint, frame_idx: u8) void {
        self.core.has_resume = true;
        self.core.resume_cp = cp;
        self.core.resume_frame_idx = frame_idx;
    }

    pub fn embedAtLineStart(self: *const Emitter) bool {
        return self.embed_line_start;
    }

    pub fn emitCheckpoint(self: *Emitter, rel_pos: usize, start_mode: u8, mode: u8, stack: []const u8) bool {
        if (stack.len > max_cp_stack) return true;
        const abs_pos = self.base + @as(u32, @intCast(rel_pos));
        if (self.core.has_last_cp and self.core.last_cp_abs == abs_pos) return true;
        self.core.fillGap(self.host, abs_pos);
        self.core.flushAll(self.host);
        if (self.core.stop) return false;
        if (!self.core.cp_active or self.core.cp_suppress > 0) return true;
        self.core.has_last_cp = true;
        self.core.last_cp_abs = abs_pos;
        const cp = Checkpoint.fromVM(start_mode, mode, stack, self.core.active_embeds[0..self.core.active_embed_len]);
        if (self.host.cp_fn) |cp_fn| {
            if (!cp_fn(self.host.ctx, abs_pos, cp)) {
                self.core.stop = true;
                return false;
            }
        }
        return true;
    }

    pub inline fn emit(self: *Emitter, start: usize, end: usize, kind: TokenKind) void {
        if (start < end) {
            self.core.emitBound(self.host, self.base, self.limit, start, end, kind);
        }
    }

    pub inline fn emitVM(self: *Emitter, start: usize, end: usize, kind: TokenKind) void {
        self.core.emitVM(self.host, self.base, self.limit, start, end, kind);
    }

    pub fn lookup(self: *const Emitter, name: []const u8) ?*const Grammar {
        if (self.reg) |r| return r.lookup(name);
        return null;
    }

    fn runGrammarScan(gr: *const Grammar, sub: []const u8, child: *Emitter) void {
        gr.scan(sub, child);
    }

    pub fn embed(
        self: *Emitter,
        src: []const u8,
        start: usize,
        end_raw: usize,
        grammar: ?*const Grammar,
        fallback_kind: TokenKind,
    ) void {
        self.embedGrammarOpt(src, start, end_raw, grammar, fallback_kind, false, null);
    }

    pub fn embedGrammarOpt(
        self: *Emitter,
        src: []const u8,
        start: usize,
        end_raw: usize,
        grammar: ?*const Grammar,
        fallback_kind: TokenKind,
        resumed: bool,
        frame: ?EmbedFrame,
    ) void {
        if (grammar) |g| {
            self.embedOpt(src, start, end_raw, fallback_kind, resumed, frame, g, runGrammarScan);
        } else {
            self.embedOpt(src, start, end_raw, fallback_kind, resumed, frame, {}, null);
        }
    }

    pub fn embedOpt(
        self: *Emitter,
        src: []const u8,
        start: usize,
        end_raw: usize,
        fallback_kind: TokenKind,
        resumed: bool,
        frame: ?EmbedFrame,
        ctx: anytype,
        comptime scan_fn: ?fn (@TypeOf(ctx), []const u8, *Emitter) void,
    ) void {
        const end = @min(end_raw, src.len);
        if (self.core.stop or start >= end) return;
        const abs_start: u32 = @max(self.base + @as(u32, @intCast(start)), self.core.last_end);
        const abs_end: u32 = @min(self.base + @as(u32, @intCast(end)), self.limit);
        if (abs_start >= abs_end) return;

        self.core.fillGap(self.host, abs_start);
        if (scan_fn) |run| {
            if (self.core.depth < max_embed_depth) {
                const prev_kind = self.core.default_kind;
                self.core.default_kind = fallback_kind;
                self.core.depth += 1;
                const pushed = if (frame) |fr| blk: {
                    if (self.core.active_embed_len < max_cp_embeds) {
                        self.core.active_embeds[self.core.active_embed_len] = fr;
                        self.core.active_embed_len += 1;
                        break :blk true;
                    }
                    self.core.cp_suppress += 1;
                    break :blk false;
                } else blk: {
                    self.core.cp_suppress += 1;
                    break :blk false;
                };
                const embed_line_start = !resumed and start > 0 and src[start - 1] == '\n';
                var child: Emitter = .{
                    .core = self.core,
                    .host = self.host,
                    .reg = self.reg,
                    .base = abs_start,
                    .limit = abs_end,
                    .resumed = resumed,
                    .embed_line_start = embed_line_start,
                };
                run(ctx, src[start..end], &child);
                if (pushed) {
                    self.core.active_embed_len -= 1;
                } else {
                    self.core.cp_suppress -= 1;
                }
                self.core.depth -= 1;
                self.core.fillGap(self.host, abs_end);
                self.core.default_kind = prev_kind;
                return;
            }
        }
        self.core.pushToken(self.host, Token.init(abs_start, abs_end, fallback_kind));
        self.core.last_end = abs_end;
    }
};

fn runScan(src: []const u8, grammar: ?*const Grammar, reg: ?*const Registry, host: SinkHost) void {
    if (src.len == 0 or src.len > std.math.maxInt(u32)) return;
    var core: SinkCore = .{ .src_len = @intCast(src.len) };
    if (grammar) |g| {
        var root: Emitter = .{
            .core = &core,
            .host = host,
            .reg = reg,
            .base = 0,
            .limit = @intCast(src.len),
        };
        g.scan(src, &root);
    }
    core.finish(host);
}

/// Streams tokens for src using grammar (and reg for embedded sub-languages).
pub fn eachToken(
    src: []const u8,
    grammar: ?*const Grammar,
    reg: ?*const Registry,
    ctx: anytype,
    comptime cb: fn (@TypeOf(ctx), Token) void,
) void {
    const CtxType = @TypeOf(ctx);
    const State = struct { user_ctx: CtxType };
    var state: State = .{ .user_ctx = ctx };
    const Adapter = struct {
        fn flush(raw: *anyopaque, tokens: []const Token) bool {
            const s: *State = @ptrCast(@alignCast(raw));
            for (tokens) |t| cb(s.user_ctx, t);
            return false;
        }
    };
    runScan(src, grammar, reg, .{ .ctx = &state, .flush_fn = &Adapter.flush });
}

/// Streams tokens while cb returns true, allowing early termination.
pub fn eachTokenWhile(
    src: []const u8,
    grammar: ?*const Grammar,
    reg: ?*const Registry,
    ctx: anytype,
    comptime cb: fn (@TypeOf(ctx), Token) bool,
) void {
    const CtxType = @TypeOf(ctx);
    const State = struct { user_ctx: CtxType };
    var state: State = .{ .user_ctx = ctx };
    const Adapter = struct {
        fn flush(raw: *anyopaque, tokens: []const Token) bool {
            const s: *State = @ptrCast(@alignCast(raw));
            for (tokens) |t| {
                if (!cb(s.user_ctx, t)) return true;
            }
            return false;
        }
    };
    runScan(src, grammar, reg, .{ .ctx = &state, .flush_fn = &Adapter.flush });
}

/// Incrementally scans tail (starting at base_offset in the document) from checkpoint.
/// Emitted tokens and checkpoint offsets use absolute document byte offsets.
/// If on_checkpoint returns false, scanning stops immediately at that line boundary.
pub fn scanFrom(
    tail: []const u8,
    base_offset: u32,
    checkpoint: Checkpoint,
    grammar: ?*const Grammar,
    reg: ?*const Registry,
    ctx: anytype,
    comptime on_token: fn (@TypeOf(ctx), Token) void,
    comptime on_checkpoint: ?fn (@TypeOf(ctx), u32, Checkpoint) bool,
) void {
    if (tail.len == 0 or @as(u64, base_offset) + tail.len > std.math.maxInt(u32)) return;
    const CtxType = @TypeOf(ctx);
    const State = struct { user_ctx: CtxType };
    var state: State = .{ .user_ctx = ctx };
    const Adapter = struct {
        fn flush(raw: *anyopaque, tokens: []const Token) bool {
            const s: *State = @ptrCast(@alignCast(raw));
            for (tokens) |t| on_token(s.user_ctx, t);
            return false;
        }
        fn cpCb(raw: *anyopaque, offset: u32, cp: Checkpoint) bool {
            const s: *State = @ptrCast(@alignCast(raw));
            return on_checkpoint.?(s.user_ctx, offset, cp);
        }
    };
    const host: SinkHost = .{
        .ctx = &state,
        .flush_fn = &Adapter.flush,
        .cp_fn = if (on_checkpoint != null) &Adapter.cpCb else null,
    };
    const end_abs: u32 = base_offset + @as(u32, @intCast(tail.len));
    var core: SinkCore = .{
        .src_len = end_abs,
        .last_end = base_offset,
        .cp_active = on_checkpoint != null,
        .has_resume = !checkpoint.isInitial(),
        .resume_cp = checkpoint,
    };
    if (grammar) |g| {
        var root: Emitter = .{
            .core = &core,
            .host = host,
            .reg = reg,
            .base = base_offset,
            .limit = end_abs,
            .resumed = base_offset > 0,
        };
        g.scan(tail, &root);
    }
    core.finish(host);
}

/// Appends tokens for src onto dst. Reusing dst across calls avoids allocations.
pub fn tokenizeInto(
    allocator: std.mem.Allocator,
    dst: *std.ArrayList(Token),
    src: []const u8,
    grammar: ?*const Grammar,
    reg: ?*const Registry,
) !void {
    const State = struct {
        alloc: std.mem.Allocator,
        dst: *std.ArrayList(Token),
        oom: bool = false,
    };
    var state: State = .{ .alloc = allocator, .dst = dst };
    const Adapter = struct {
        fn flush(raw: *anyopaque, tokens: []const Token) bool {
            const s: *State = @ptrCast(@alignCast(raw));
            s.dst.appendSlice(s.alloc, tokens) catch {
                s.oom = true;
                return true;
            };
            return false;
        }
    };
    runScan(src, grammar, reg, .{ .ctx = &state, .flush_fn = &Adapter.flush });
    if (state.oom) return error.OutOfMemory;
}

/// Tokenizes src into a newly allocated slice of Token (caller frees with allocator.free).
pub fn tokenize(
    allocator: std.mem.Allocator,
    src: []const u8,
    grammar: ?*const Grammar,
    reg: ?*const Registry,
) ![]Token {
    if (src.len == 0) return &.{};
    const est = @min(src.len / 6 + 4, 4096);
    var dst: std.ArrayList(Token) = try .initCapacity(allocator, est);
    errdefer dst.deinit(allocator);
    try tokenizeInto(allocator, &dst, src, grammar, reg);
    return dst.toOwnedSlice(allocator);
}
