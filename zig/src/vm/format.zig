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
    rule_code: []const u8 = &.{},
};

pub const CompiledPool = struct {
    str_blob: []const u8,
    str_offs: []const u16,
    masks: []const BitMask,
    pat_code: []const u8,
    rule_code: []const u8,
};

pub const VMSpec = struct {
    name: []const u8,
    aliases: []const []const u8 = &.{},
    start_mode: u8 = 0,
    pool: *const CompiledPool,
    tables: []const WordTableSpec = &.{},
    embeds: []const *const fn () *const Grammar = &.{},
    parent_code: []const u8 = "",
    code: []const u8,
};

pub const op_lit: u8 = 0;
pub const op_word: u8 = 1;
pub const op_number: u8 = 2;
pub const op_quoted: u8 = 3;
pub const op_comment: u8 = 4;
pub const op_pat: u8 = 5;
pub const op_shared_ref: u8 = 6;
pub const op_shared_ref_trans: u8 = 7;

pub const pat_op_ret: u8 = 0;
pub const pat_op_lit: u8 = 1;
pub const pat_op_lit_fold: u8 = 2;
pub const pat_op_class: u8 = 3;
pub const pat_op_span: u8 = 4;
pub const pat_op_any_utf8: u8 = 5;
pub const pat_op_assert: u8 = 6;
pub const pat_op_choice: u8 = 7;
pub const pat_op_commit: u8 = 8;
pub const pat_op_jump: u8 = 9;
pub const pat_op_look: u8 = 10;
pub const pat_op_mark: u8 = 11;
pub const pat_op_emit: u8 = 12;
pub const pat_op_emit_table: u8 = 13;
pub const pat_op_embed: u8 = 14;
pub const pat_op_balanced: u8 = 15;
pub const pat_op_until: u8 = 16;
pub const pat_op_scan_fence_close: u8 = 17;
pub const pat_op_scan_delim_close: u8 = 18;
pub const pat_op_scan_line_close: u8 = 19;
pub const pat_op_scan_indent_block: u8 = 20;
pub const pat_op_set_limit: u8 = 21;
pub const pat_op_std_num: u8 = 22;
pub const pat_op_scan_escape: u8 = 23;

pub const hdr_at_line_start: u8 = 1 << 0;
pub const hdr_prev_mask: u8 = 1 << 1;
pub const hdr_prev_invert: u8 = 1 << 2;
pub const hdr_trans: u8 = 1 << 3;

pub const lf_case_insensitive: u8 = 1 << 0;
pub const lf_require_space_after: u8 = 1 << 1;
pub const lf_has_next_mask: u8 = 1 << 2;

pub const wf_require_table_hit: u8 = 1 << 0;
pub const wf_call_paren: u8 = 1 << 1;
pub const wf_has_fallback: u8 = 1 << 3;
pub const wf_has_word_trans: u8 = 1 << 4;
pub const wf_has_kind_trans: u8 = 1 << 5;

pub const wc_before_table: u8 = 0;
pub const wc_on_table_hit: u8 = 1;
pub const wc_on_fallback: u8 = 2;
pub const max_word_checks: usize = 3;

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

pub const mf_has_lit_guard: u8 = 1 << 0;
pub const mf_has_default_kind: u8 = 1 << 1;
pub const mf_has_newline_trans: u8 = 1 << 2;
pub const mf_has_default_trans: u8 = 1 << 3;
pub const mf_has_fast_ident: u8 = 1 << 4;
pub const mf_has_ident_guard: u8 = 1 << 5;
pub const mf_has_fast_quoted: u8 = 1 << 6;
pub const mf_has_fast_num: u8 = 1 << 7;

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
pub const act_ident_simple: u8 = 4;
pub const act_ident_fast: u8 = 5;
pub const act_ident_guard: u8 = 6;
pub const act_number_fast: u8 = 7;
pub const act_pop_reconsume: u8 = 8;
pub const act_quoted_fast0: u8 = 9;
pub const act_quoted_fast1: u8 = 10;
pub const act_lit_guard: u8 = 11;
pub const act_emit_single_base: u8 = 12;
pub const act_emit_trans_base: u8 = 29;
pub const act_direct_base: u8 = 45;
pub const act_chain_base: u8 = 160;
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

pub const VMTrans = struct {
    op: u8 = tr_stay,
    mode: u8 = 0,
    ret_mode: u8 = 0xff,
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
    n_checks: u8 = 0,
    trans: VMTrans = .{},
    kind_trans: VMTrans = .{},
    word_trans_fold: bool = false,
    wt_first_mask: BitMask = empty_mask,
    word_trans: Span = .{},
    checks: [max_word_checks]VMWordCheck = @splat(.{}),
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
    stop_mask: u8 = 0,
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
};

pub const FastLitGuard = struct {
    mask_idx: u8 = no_mask,
    chain_idx: u8 = 0,
    emit: TokenKind = .plain,
    trans: VMTrans = .{},
};

pub const CompiledMode = struct {
    action: [256]u8 = @splat(0),
    default_kind: TokenKind = .plain,
    newline_tr: VMTrans = .{},
    default_tr: VMTrans = .{},
    num_trans: VMTrans = .{},
    num_suffix_mask: u8 = no_mask,
    num_suffix_pat: u16 = 0,
    fast_ident_idx: u8 = no_rule,
    fast_quoted_idx: [2]u8 = .{ no_rule, no_rule },
    ident_guard_mask: u8 = no_mask,
    guard_chain_off: u16 = no_off,
    fast_single_off: u16 = 0,
    chains_off: u16 = 0,
    lit_guards_off: u16 = 0,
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
    fast_single_pool: []const FastSingleLit,
    lit_guard_pool: []const FastLitGuard,
    chain_spans: []const Span,
    chain_data: []const u8,
    guard_chain_pool: []const u8,
    modes: []const CompiledMode,
    embeds: []const *const fn () *const Grammar,
    start_mode: u8 = 0,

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

    pub inline fn guardChainByte(self: *const CompiledVM, m: *const CompiledMode, b: u8) u8 {
        return self.guard_chain_pool[@as(usize, m.guard_chain_off) + b];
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

pub inline fn isWordSpace(c: u8) bool {
    return c == ' ' or c == '\t' or c == '\r' or c == '\n';
}

pub inline fn skipHSpace(src: []const u8, start: usize) usize {
    var pos = start;
    while (pos < src.len and src[pos] <= ' ' and (src[pos] == ' ' or src[pos] == '\t')) pos += 1;
    return pos;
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
