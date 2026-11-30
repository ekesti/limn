const std = @import("std");
const engine = @import("../engine.zig");
const token = @import("../token.zig");
const wordtable = @import("../wordtable.zig");

pub const Emitter = engine.Emitter;
pub const Grammar = engine.Grammar;
pub const TokenKind = token.TokenKind;
pub const WordGroup = wordtable.WordGroup;
pub const WordTable = wordtable.WordTable;

pub const WordTableSpec = struct {
    fold_case: bool = false,
    groups: []const WordGroup = &.{},
};

pub const VMSpec = struct {
    name: []const u8,
    aliases: []const []const u8 = &.{},
    start_mode: u8 = 0,
    tables: []const WordTableSpec = &.{},
    strings: []const []const u8 = &.{},
    masks: []const []const u8 = &.{},
    embeds: []const *const fn () *const Grammar = &.{},
    pat_code: []const u8 = &.{},
    code: []const u8,
};

pub const op_lit: u8 = 0;
pub const op_word: u8 = 1;
pub const op_number: u8 = 2;
pub const op_quoted: u8 = 3;
pub const op_comment: u8 = 4;
pub const op_pat: u8 = 5;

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
pub const pat_op_scan_inline_close: u8 = 19;
pub const pat_op_scan_line_close: u8 = 20;
pub const pat_op_scan_indent_block: u8 = 21;
pub const pat_op_line_cont_limit: u8 = 22;
pub const pat_op_set_limit: u8 = 23;
pub const pat_op_table_has: u8 = 24;
pub const pat_op_std_num: u8 = 25;
pub const pat_op_skip_to_limit: u8 = 26;
pub const pat_op_scan_escape: u8 = 27;

pub const hdr_at_line_start: u8 = 1 << 0;
pub const hdr_prev_mask: u8 = 1 << 1;
pub const hdr_prev_invert: u8 = 1 << 2;
pub const hdr_trans: u8 = 1 << 3;

pub const lf_case_insensitive: u8 = 1 << 0;
pub const lf_require_space_after: u8 = 1 << 1;
pub const lf_has_next_mask: u8 = 1 << 2;

pub const wf_require_table_hit: u8 = 1 << 0;
pub const wf_call_paren: u8 = 1 << 1;
pub const wf_bang_macro: u8 = 1 << 2;
pub const wf_has_fallback: u8 = 1 << 3;
pub const wf_has_word_trans: u8 = 1 << 4;
pub const wf_has_kwd_trans: u8 = 1 << 5;

pub const wc_before_table: u8 = 0;
pub const wc_on_table_hit: u8 = 1;
pub const wc_on_fallback: u8 = 2;
pub const max_word_checks: usize = 3;

pub const nf_dot_leading: u8 = 1 << 0;

pub const qesc_none: u8 = 0;
pub const qesc_backslash_skip: u8 = 1;
pub const qesc_backslash: u8 = 2;
pub const qesc_doubled: u8 = 3;

pub const qf_esc_mask: u8 = 3;
pub const qf_multiline: u8 = 1 << 2;
pub const qf_triple: u8 = 1 << 3;
pub const qf_has_prefix: u8 = 1 << 4;
pub const qf_prefix_fold: u8 = 1 << 5;
pub const qf_colon_key: u8 = 1 << 6;

pub const cf_block: u8 = 1 << 0;
pub const cf_nested: u8 = 1 << 1;
pub const cf_emit_todo: u8 = 1 << 2;

pub const mf_has_lit_guard: u8 = 1 << 0;
pub const mf_has_default_kind: u8 = 1 << 1;
pub const mf_has_newline_trans: u8 = 1 << 2;
pub const mf_has_default_trans: u8 = 1 << 3;
pub const mf_has_fast_ident: u8 = 1 << 4;
pub const mf_has_ident_guard: u8 = 1 << 5;
pub const mf_has_fast_quoted: u8 = 1 << 6;
pub const mf_has_num_trans: u8 = 1 << 7;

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
pub const max_emit_trans_slots: usize = 16;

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
    word: []const u8,
    trans: VMTrans,
};

pub const VMWordCheck = struct {
    when: u8 = 0,
    kind: TokenKind = .plain,
    skip_table: i8 = -1,
    guard: BitMask = empty_mask,
    pat_off: u16 = 0,
};

pub const VMRule = struct {
    op: u8 = 0,
    hdr: u8 = 0,
    prev_mask: BitMask = empty_mask,
    trans: VMTrans = .{},
    emit: TokenKind = .plain,
    sub8: u8 = 0,
    lits: []const []const u8 = &.{},
    next_mask: BitMask = empty_mask,
    cont_mask: BitMask = empty_mask,
    table_idx: i8 = -1,
    fallback_kind: TokenKind = .plain,
    word_trans: []const VMWordTrans = &.{},
    kwd_trans: VMTrans = .{},
    checks: [max_word_checks]VMWordCheck = @splat(.{}),
    n_checks: u8 = 0,
    quote_byte: u8 = 0,
    open: []const u8 = "",
    close_str: []const u8 = "",
    pat_off: u16 = 0,
};

pub const FastIdentInfo = struct {
    cont: [256]u8 = @splat(0),
    table_idx: i8 = -1,
    simple: bool = false,
    bang_macro: bool = false,
    call_paren: bool = false,
    checks: [max_word_checks]VMWordCheck = @splat(.{}),
    n_checks: u8 = 0,
    fallback_kind: TokenKind = .plain,
    wt_first_mask: BitMask = empty_mask,
    word_trans: []const VMWordTrans = &.{},
    non_table_wt_mask: BitMask = empty_mask,
    non_table_word_trans: []const VMWordTrans = &.{},
    kwd_trans: VMTrans = .{},
    trans: VMTrans = .{},
};

pub const FastQuotedInfo = struct {
    stop: [256]u8 = @splat(0),
    quote_byte: u8 = 0,
    emit: TokenKind = .plain,
    esc_mode: u8 = qesc_none,
    multiline: bool = false,
    colon_key: bool = false,
    trans: VMTrans = .{},
};

pub const FastSingleLit = struct {
    emit: TokenKind = .plain,
    trans: VMTrans = .{},
};

pub const FastLitGuard = struct {
    mask: BitMask = empty_mask,
    chain_idx: u8 = 0,
    emit: TokenKind = .plain,
    trans: VMTrans = .{},
};

pub const CompiledMode = struct {
    action: [256]u8 = @splat(0),
    fast_single: [max_emit_trans_slots]FastSingleLit = @splat(.{}),
    default_kind: TokenKind = .plain,
    newline_tr: VMTrans = .{},
    default_tr: VMTrans = .{},
    num_trans: VMTrans = .{},
    ident_guard_mask: BitMask = empty_mask,
    chains: []const []const u8 = &.{},
    lit_guards: []const FastLitGuard = &.{},
    guard_chain: [256]u8 = @splat(0),
    fast_ident: FastIdentInfo = .{},
    fast_quoted: [2]FastQuotedInfo = .{ .{}, .{} },
};

pub const CompiledVM = struct {
    tables: []const WordTable,
    strings: []const []const u8,
    masks: []const BitMask,
    pat_code: []const u8,
    rules: []const VMRule,
    modes: []const CompiledMode,
    embeds: []const *const fn () *const Grammar,
    start_mode: u8 = 0,
};

pub const ExecResult = struct {
    end: usize,
    tr: VMTrans,
};

pub inline fn wtTag(first: u8, last: u8, len: usize) u8 {
    return first ^ (last << 3) ^ (@as(u8, @truncate(len)) *% 17);
}

pub fn lookupWordTrans(w: []const u8, list: []const VMWordTrans) ?VMWordTrans {
    for (list) |wt| {
        if (std.mem.eql(u8, wt.word, w)) return wt;
    }
    return null;
}

pub inline fn isWordSpace(c: u8) bool {
    return c == ' ' or c == '\t' or c == '\r' or c == '\n';
}

pub inline fn isBangMacroAt(src: []const u8, end: usize) bool {
    if (end >= src.len or src[end] != '!') return false;
    if (end + 1 >= src.len) return true;
    return switch (src[end + 1]) {
        '(', '[', '{', ' ', '\t', '\r', '\n' => true,
        else => false,
    };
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
