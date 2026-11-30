pub const cursor = @import("cursor.zig");
const detect_mod = @import("detect.zig");
pub const engine = @import("engine.zig");
pub const lang = @import("generated/lang.zig");
pub const render = @import("render.zig");
pub const theme = @import("generated/themes.zig");
pub const token = @import("token.zig");
pub const wordtable = @import("wordtable.zig");

pub const TokenKind = token.TokenKind;
pub const Token = token.Token;
pub const kind_count = token.kind_count;
pub const kind_names = token.kind_names;
pub const semantic_kinds = token.semantic_kinds;
pub const SplitLines = token.SplitLines;
pub const splitLines = token.splitLines;

pub const WordGroup = wordtable.WordGroup;
pub const WordTable = wordtable.WordTable;

pub const ScanFn = engine.ScanFn;
pub const Grammar = engine.Grammar;
pub const Registry = engine.Registry;
pub const Emitter = engine.Emitter;
pub const eachToken = engine.eachToken;
pub const eachTokenWhile = engine.eachTokenWhile;
pub const tokenizeInto = engine.tokenizeInto;
pub const tokenize = engine.tokenize;

pub const detect = detect_mod.detect;
pub const detectIn = detect_mod.detectIn;
