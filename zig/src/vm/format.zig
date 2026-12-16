const std = @import("std");
const engine = @import("../engine.zig");
const token = @import("../token.zig");
const wordtable = @import("../wordtable.zig");

pub const Emitter = engine.Emitter;
pub const Grammar = engine.Grammar;
pub const TokenKind = token.TokenKind;
pub const WordGroup = wordtable.WordGroup;
pub const WordSlot = wordtable.WordSlot;
pub const WordTable = wordtable.WordTable;

pub const WordTableSpec = struct {
    fold_case: bool = false,
    base: u8 = 0,
    groups: []const WordGroup = &.{},
};

pub const PoolSpec = struct {
    strings: []const []const u8 = &.{},
    masks: []const []const u8 = &.{},
    pat_code: []const u8 = &.{},
};

pub const CompiledPool = struct {
    str_blob: []const u8,
    str_offs: []const u16,
    masks: []const BitMask,
    pat_code: []const u8,
};

pub const VMSpec = struct {
    name: []const u8,
    aliases: []const []const u8 = &.{},
    start_mode: u8 = 0,
    pool: *const CompiledPool,
    tables: []const WordTableSpec = &.{},
    embeds: []const *const fn () *const Grammar = &.{},
    code: []const u8,
};

pub const op_lit: u8 = 0;
pub const op_word: u8 = 1;
pub const op_number: u8 = 2;
pub const op_quoted: u8 = 3;
pub const op_comment: u8 = 4;
pub const op_pat: u8 = 5;

pub const pat_op_ret: u8 = 0;
pub const pat_op_byte: u8 = 1;
pub const pat_op_lit: u8 = 2;
pub const pat_op_lit_fold: u8 = 3;
pub const pat_op_class: u8 = 4;
pub const pat_op_span0: u8 = 5;
pub const pat_op_span1: u8 = 6;
pub const pat_op_span_range: u8 = 7;
pub const pat_op_any_utf8: u8 = 8;
pub const pat_op_assert: u8 = 9;
pub const pat_op_choice8: u8 = 10;
pub const pat_op_choice16: u8 = 11;
pub const pat_op_commit8: u8 = 12;
pub const pat_op_commit16: u8 = 13;
pub const pat_op_look: u8 = 14;
pub const pat_op_mark: u8 = 15;
pub const pat_op_emit_cur: u8 = 16;
pub const pat_op_emit_span: u8 = 17;
pub const pat_op_emit_table: u8 = 18;
pub const pat_op_embed: u8 = 19;
pub const pat_op_balanced: u8 = 20;
pub const pat_op_until: u8 = 21;
pub const pat_op_scan_delim_close: u8 = 22;
pub const pat_op_scan_line_close: u8 = 23;
pub const pat_op_scan_indent_block: u8 = 24;
pub const pat_op_set_limit: u8 = 25;
pub const pat_op_std_num: u8 = 26;
pub const pat_op_scan_escape: u8 = 27;

pub const hdr_at_line_start: u8 = 1 << 0;
pub const hdr_prev_mask: u8 = 1 << 1;
pub const hdr_prev_invert: u8 = 1 << 2;
pub const hdr_trans: u8 = 1 << 3;

pub const lf_case_insensitive: u8 = 1 << 0;
pub const lf_require_space_after: u8 = 1 << 1;
pub const lf_has_next_mask: u8 = 1 << 2;
pub const lf_inline_bytes: u8 = 1 << 3;

pub const wf_require_table_hit: u8 = 1 << 0;
pub const wf_call_paren: u8 = 1 << 1;
pub const wf_camel_type: u8 = 1 << 2;
pub const wf_has_fallback: u8 = 1 << 3;
pub const wf_has_word_trans: u8 = 1 << 4;
pub const wf_has_kind_trans: u8 = 1 << 5;

pub const wc_before_table: u8 = 0;
pub const wc_on_table_hit: u8 = 1;
pub const wc_on_fallback: u8 = 2;
pub const wc_consume: u8 = 1 << 2;
pub const wc_no_space: u8 = 1 << 3;
pub const wc_has_trans: u8 = 1 << 4;

pub const nf_dot_leading: u8 = 1 << 0;
pub const nf_has_suffix: u8 = 1 << 1;

pub const qesc_none: u8 = 0;
pub const qesc_backslash_skip: u8 = 1;
pub const qesc_backslash: u8 = 2;
pub const qesc_doubled: u8 = 3;

pub const qf_esc_mask: u8 = 3;
pub const qf_multiline: u8 = 1 << 2;
pub const qf_triple: u8 = 1 << 3;
pub const qf_has_prefix: u8 = 1 << 4;
pub const qf_prefix_fold: u8 = 1 << 5;
pub const qf_has_esc_flags: u8 = 1 << 6;

pub const cf_block: u8 = 1 << 0;
pub const cf_nested: u8 = 1 << 1;

pub const mf_skip_spaces: u8 = 1 << 0;
pub const mf_has_default_kind: u8 = 1 << 1;
pub const mf_has_newline_trans: u8 = 1 << 2;
pub const mf_has_default_trans: u8 = 1 << 3;

pub const plc_strip_space: u8 = 1 << 0;
pub const plc_strip_tab: u8 = 1 << 1;
pub const plc_allow_trail: u8 = 1 << 2;
pub const plc_fence_repeat: u8 = 1 << 3;

pub const pef_mode_mask: u8 = 3;
pub const pef_tracked: u8 = 1 << 2;
pub const pef_close_kind_shift: u3 = 3;

pub const tr_stay: u8 = 0;
pub const tr_set: u8 = 1;
pub const tr_push: u8 = 2;
pub const tr_pop: u8 = 3;
pub const tr_reset: u8 = 4;
pub const tr_pop_reconsume: u8 = 5;
pub const tr_push_ret: u8 = 6;
pub const tr_set_reconsume: u8 = 7;

pub const act_skip_ws: u8 = 0;
pub const act_skip_ws_nl: u8 = 1;
pub const act_default_run: u8 = 2;
pub const act_newline: u8 = 3;
pub const act_pop_reconsume: u8 = 4;
pub const act_ident: u8 = 5;
pub const act_emit_single_base: u8 = 6; // 6..22 (17 TokenKinds)
pub const act_emit_trans_base: u8 = 23; // 23..38 (16 slots)
pub const act_guard_base: u8 = 39; // 39..54 (16 slots)
pub const act_direct_base: u8 = 55; // 55..223 (169 rules)
pub const act_chain_base: u8 = 224; // 224..255 (32 chains)

pub const max_emit_trans_slots: usize = act_guard_base - act_emit_trans_base;
pub const max_guard_slots: usize = act_direct_base - act_guard_base;
pub const max_direct_rules: usize = act_chain_base - act_direct_base;
pub const max_chains: usize = 256 - @as(usize, act_chain_base);

pub const guard_fallback_ident: u8 = 0xff;
pub const guard_flag_line_start: u8 = 1 << 0;

pub const no_mask: u8 = 0xff;
pub const no_table: u8 = 0xff;
pub const no_rule: u8 = 0xff;
pub const no_off: u16 = 0xffff;

pub const Span = struct {
    off: u16 = 0,
    len: u8 = 0,
};

pub const BitMask = [4]u64;
pub const empty_mask: BitMask = .{ 0, 0, 0, 0 };

pub fn makeBitMask(comptime s: []const u8) BitMask {
    var m: BitMask = empty_mask;
    var i: usize = 0;
    while (i + 1 < s.len) : (i += 2) {
        const lo: usize = s[i];
        const hi: usize = s[i + 1];
        var b = lo;
        while (b <= hi) : (b += 1) {
            m[b >> 6] |= @as(u64, 1) << @intCast(b & 63);
        }
    }
    return m;
}

pub inline fn hasBit(m: BitMask, b: u8) bool {
    return (m[b >> 6] & (@as(u64, 1) << @intCast(b & 63))) != 0;
}

pub inline fn setBit(m: *BitMask, b: u8) void {
    m[b >> 6] |= @as(u64, 1) << @intCast(b & 63);
}

pub inline fn orMask(dst: *BitMask, src: BitMask) void {
    dst[0] |= src[0];
    dst[1] |= src[1];
    dst[2] |= src[2];
    dst[3] |= src[3];
}

pub inline fn maskIsEmpty(m: BitMask) bool {
    return (m[0] | m[1] | m[2] | m[3]) == 0;
}

pub const VMTrans = struct {
    op: u8 = tr_stay,
    mode: u8 = 0,
    ret_mode: u8 = 0xff,

    pub fn eql(self: VMTrans, other: VMTrans) bool {
        return self.op == other.op and self.mode == other.mode and self.ret_mode == other.ret_mode;
    }
};

pub const VMWordTrans = struct {
    word_idx: u8,
    trans: VMTrans,
};

pub const VMWordCheck = struct {
    when: u8 = 0,
    kind: TokenKind = .plain,
    consume: bool = false,
    no_space: bool = false,
    skip_table: u8 = no_table,
    guard_mask: u8 = no_mask,
    pat_off: u16 = 0,
    trans: VMTrans = .{},
};

pub const RuleRef = struct {
    op: u8 = 0,
    sub: u8 = 0,
};

pub const LitRule = struct {
    hdr: u8 = 0,
    prev_mask: u8 = no_mask,
    emit: TokenKind = .plain,
    flags: u8 = 0,
    next_mask: u8 = no_mask,
    trans: VMTrans = .{},
    lits: Span = .{},
};

pub const WordRule = struct {
    hdr: u8 = 0,
    prev_mask: u8 = no_mask,
    flags: u8 = 0,
    cont_mask: u8 = no_mask,
    table_idx: u8 = no_table,
    fallback_kind: TokenKind = .plain,
    kind_trans_kind: TokenKind = .plain,
    check_phases: u8 = 0, // bit0=BeforeTable, bit1=OnTableHit, bit2=OnFallback
    trans: VMTrans = .{},
    kind_trans: VMTrans = .{},
    word_trans_fold: bool = false,
    wt_mask_idx: u16 = no_off,
    word_trans: Span = .{},
    checks: Span = .{},
    check_adj_mask_idx: u16 = no_off,
    check_ws_mask_idx: u16 = no_off,
};

pub const NumRule = struct {
    hdr: u8 = 0,
    prev_mask: u8 = no_mask,
    flags: u8 = 0,
    suffix_mask: u8 = no_mask,
    trans: VMTrans = .{},
    suffix_pat: u16 = 0,
};

pub const QuotedRule = struct {
    hdr: u8 = 0,
    prev_mask: u8 = no_mask,
    quote_byte: u8 = 0,
    emit: TokenKind = .plain,
    flags: u8 = 0,
    esc_flags: u8 = 0,
    trans: VMTrans = .{},
    prefix_idx: u8 = no_mask,
};

pub const CommentRule = struct {
    hdr: u8 = 0,
    prev_mask: u8 = no_mask,
    flags: u8 = 0,
    trans: VMTrans = .{},
    open_idx: u8 = no_mask,
    close_idx: u8 = no_mask,
    lits: Span = .{},
};

pub const PatRule = struct {
    hdr: u8 = 0,
    prev_mask: u8 = no_mask,
    trans: VMTrans = .{},
    pat_off: u16 = 0,
};

pub const FastSingleLit = struct {
    emit: TokenKind = .plain,
    trans: VMTrans = .{},

    pub fn eql(self: FastSingleLit, other: FastSingleLit) bool {
        return self.emit == other.emit and self.trans.eql(other.trans);
    }
};

pub const FastGuard = struct {
    mask_idx: u16 = no_off, // index into cm.guard_masks, or no_off for atLineStart-only
    chain_idx: u8 = 0,
    flags: u8 = 0, // bit 0 = guard_flag_line_start
    fallback_emit: u8 = 0, // 0..16 = TokenKind, 0xff = guard_fallback_ident
    fallback_trans: VMTrans = .{},

    pub fn eql(self: FastGuard, other: FastGuard) bool {
        return self.mask_idx == other.mask_idx and
            self.chain_idx == other.chain_idx and
            self.flags == other.flags and
            self.fallback_emit == other.fallback_emit and
            self.fallback_trans.eql(other.fallback_trans);
    }
};

pub const CompiledMode = struct {
    action: [129]u8 = @splat(0),
    default_kind: TokenKind = .plain,
    default_stop_cnt: u8 = 0xff,
    default_stops: [3]u8 = .{ 0, 0, 0 },
    fast_ident_idx: u8 = no_rule,
    newline_tr: VMTrans = .{},
    default_tr: VMTrans = .{},
    fast_single_off: u16 = 0,
    guards_off: u16 = 0,
    chains_off: u16 = 0,

    pub inline fn act(self: *const CompiledMode, b: u8) u8 {
        return self.action[@min(b, 128)];
    }
};

pub const CompiledVM = struct {
    tables: []const WordTable,
    wt_blob: []const u8,
    wt_slots: []const WordSlot,
    str_blob: []const u8,
    str_offs: []const u16,
    masks: []const BitMask,
    pat_code: []const u8,
    rule_refs: []const RuleRef,
    lits: []const LitRule,
    words: []const WordRule,
    nums: []const NumRule,
    quoted: []const QuotedRule,
    comments: []const CommentRule,
    pats: []const PatRule,
    str_idx_pool: []const u8,
    word_trans_pool: []const VMWordTrans,
    word_checks_pool: []const VMWordCheck,
    fast_single_pool: []const FastSingleLit,
    guard_pool: []const FastGuard,
    guard_masks: []const BitMask,
    chain_spans: []const Span,
    chain_data: []const u8,
    modes: []const CompiledMode,
    embeds: []const *const fn () *const Grammar,

    pub inline fn str(self: *const CompiledVM, idx: u8) []const u8 {
        return self.str_blob[self.str_offs[idx]..self.str_offs[@as(usize, idx) + 1]];
    }

    pub inline fn tableLookup(self: *const CompiledVM, idx: usize, word: []const u8) TokenKind {
        return self.tables[idx].lookup(self.wt_blob, self.wt_slots, word);
    }

    pub inline fn chainAt(self: *const CompiledVM, m: *const CompiledMode, c_idx: usize) []const u8 {
        const sp = self.chain_spans[@as(usize, m.chains_off) + c_idx];
        return self.chain_data[sp.off .. @as(usize, sp.off) + sp.len];
    }

    pub inline fn wordChecks(self: *const CompiledVM, span: Span) []const VMWordCheck {
        return self.word_checks_pool[span.off .. @as(usize, span.off) + span.len];
    }
};

pub const ExecResult = struct {
    end: usize,
    tr: VMTrans,
};

pub inline fn wtTag(first: u8, last: u8, len: usize, fold: bool) u8 {
    const f = if (fold) std.ascii.toLower(first) else first;
    const l = if (fold) std.ascii.toLower(last) else last;
    return f ^ (l << 3) ^ (@as(u8, @truncate(len)) *% 17);
}

pub fn lookupWordTrans(cm: *const CompiledVM, w: []const u8, span: Span, fold: bool) ?VMWordTrans {
    for (cm.word_trans_pool[span.off .. @as(usize, span.off) + span.len]) |wt| {
        const s = cm.str(wt.word_idx);
        const eq = if (fold) std.ascii.eqlIgnoreCase(s, w) else std.mem.eql(u8, s, w);
        if (eq) return wt;
    }
    return null;
}

pub inline fn isCamelType(w: []const u8) bool {
    if (w[0] < 'A' or w[0] > 'Z') return false;
    for (w[1..]) |c| {
        if (c >= 'a' and c <= 'z') return true;
    }
    return false;
}

pub inline fn isWordSpace(c: u8) bool {
    return c == ' ' or c == '\t' or c == '\r' or c == '\n';
}

pub inline fn skipHSpace(src: []const u8, start: usize) usize {
    var pos = start;
    while (pos < src.len and (src[pos] == ' ' or src[pos] == '\t')) pos += 1;
    return pos;
}

pub inline fn byteOrNL(src: []const u8, pos: usize) u8 {
    return if (pos < src.len) src[pos] else '\n';
}

pub inline fn matchPrefix(src: []const u8, pos: usize, pat: []const u8, fold: bool) bool {
    if (src.len - pos < pat.len) return false;
    const s = src[pos .. pos + pat.len];
    return if (fold) std.ascii.eqlIgnoreCase(s, pat) else std.mem.eql(u8, s, pat);
}

pub inline fn skipUTF8Char(src: []const u8, pos: usize) usize {
    var end = pos + 1;
    while (end < src.len and (src[end] & 0xc0) == 0x80) end += 1;
    return end;
}

pub inline fn findNL(src: []const u8, start: usize, limit: usize) usize {
    return if (std.mem.indexOfScalar(u8, src[start..limit], '\n')) |nl| start + nl else limit;
}
