import { TOKEN_KIND_ID } from "../dsl/ir.ts";
import {
  COMPILED_DETECT,
  DETECT_BOOSTS,
  DETECT_LANG_ID,
  DETECT_LANGS,
  DETECT_LINE_RULES,
  DETECT_MAX_BYTES,
  DETECT_MIN_SCORE,
  DETECT_PREFIXES,
  DETECT_SHEBANGS,
  DETECT_WRAPS,
  DetectLineFlag,
  DetectLinePrefixFlag,
  type DetectHit,
} from "../../grammars/detect.ts";
import { ALL_LANGS } from "../../grammars/index.ts";
import { THEMES, TOKEN_KEYS } from "../../themes/index.ts";
import { type EncodedLang, escapeByteStr } from "../bytecode/encode.ts";
import {
  type GeneratedFile,
  HEADER,
  runFormatter,
  snakeCase,
} from "./common.ts";

function zigThemeIdent(name: string): string {
  return name === "default" ? "default_theme" : snakeCase(name);
}

function zigIdent(name: string): string {
  return name === "asm" ? '@"asm"' : name;
}

function renderZigThemes(): string {
  const lines: string[] = [
    HEADER,
    "",
    'const std = @import("std");',
    'const types = @import("../theme.zig");',
    "",
    "pub const ColorScheme = types.ColorScheme;",
    "pub const Rgb = types.Rgb;",
    "pub const Color = types.Color;",
    "pub const Palette = types.Palette;",
    "pub const Theme = types.Theme;",
    "pub const parseHexRgb = types.parseHexRgb;",
  ];

  for (const th of THEMES) {
    const id = zigThemeIdent(th.name);
    const scheme = th.scheme === "dark" ? ".dark" : ".light";
    lines.push(
      "",
      `/// ${th.doc}`,
      `pub const ${id}: Theme = .{`,
      `    .name = ${JSON.stringify(th.name)},`,
      `    .scheme = ${scheme},`,
      `    .bg = Color.init(${JSON.stringify(th.bg)}),`,
      `    .fg = Color.init(${JSON.stringify(th.fg)}),`,
      `    .numbers = Color.init(${JSON.stringify(th.numbers)}),`,
      "    .tokens = .{",
      "        Color.empty,",
    );
    for (const key of TOKEN_KEYS) {
      lines.push(`        Color.init(${JSON.stringify(th.tokens[key])}),`);
    }
    lines.push("    },", "};");
  }

  const sortedNames = THEMES.map((t) => t.name).sort();
  lines.push(
    "",
    "/// Sorted list of all built-in theme names.",
    "pub const names: []const [:0]const u8 = &.{",
  );
  for (const name of sortedNames) {
    lines.push(`    ${JSON.stringify(name)},`);
  }
  lines.push("};", "");

  lines.push("const all_themes: []const *const Theme = &.{");
  for (const th of THEMES) {
    lines.push(`    &${zigThemeIdent(th.name)},`);
  }
  lines.push(
    "};",
    "",
    "/// Looks up a built-in theme by name (ASCII case-insensitive, trimmed).",
    "pub fn byName(name: []const u8) ?*const Theme {",
    '    const trimmed = std.mem.trim(u8, name, " \\t\\n\\r");',
    "    for (all_themes) |th| {",
    "        if (std.ascii.eqlIgnoreCase(trimmed, th.name)) return th;",
    "    }",
    "    return null;",
    "}",
  );

  return runFormatter(["zig", "fmt", "--stdin"], lines.join("\n") + "\n");
}

function renderZigGrammars(encodedLangs: readonly EncodedLang[]): string {
  const lines: string[] = [
    HEADER,
    "",
    'const engine = @import("../engine.zig");',
    'const vm = @import("../vm.zig");',
  ];

  for (const enc of encodedLangs) {
    const { spec, strings, masks, embeds, patCode, code } = enc;
    const zVar = snakeCase(spec.name);
    const zId = zigIdent(zVar);
    lines.push(
      "",
      `const ${zVar}_grammar: engine.Grammar = vm.makeVMGrammar(.{`,
      `    .name = ${JSON.stringify(spec.name)},`,
    );
    if (spec.aliases?.length) {
      lines.push(
        `    .aliases = &.{ ${spec.aliases.map((a) => JSON.stringify(a)).join(", ")} },`,
      );
    }
    if (spec.tables.length) {
      lines.push("    .tables = &.{");
      for (const tbl of spec.tables) {
        const grp = tbl.groups
          .map(
            ([k, w]) =>
              `.{ .kind = @enumFromInt(${TOKEN_KIND_ID[k]}), .words = ${JSON.stringify(w)} }`,
          )
          .join(", ");
        lines.push(
          `        .{ .fold_case = ${!!tbl.foldCase}, .groups = &.{ ${grp} } },`,
        );
      }
      lines.push("    },");
    }
    if (strings.length) {
      lines.push(
        `    .strings = &.{ ${strings.map((s) => escapeByteStr(s)).join(", ")} },`,
      );
    }
    if (masks.length) {
      lines.push(
        `    .masks = &.{ ${masks.map((m) => escapeByteStr(m)).join(", ")} },`,
      );
    }
    if (embeds.length) {
      lines.push(
        `    .embeds = &.{ ${embeds.map((n) => zigIdent(snakeCase(n))).join(", ")} },`,
      );
    }
    if (patCode.length) {
      lines.push(`    .pat_code = &.{ ${patCode.join(", ")} },`);
    }
    lines.push(
      `    .code = &.{ ${code.join(", ")} },`,
      "});",
      "",
      ...(spec.internal
        ? [`fn ${zId}() *const engine.Grammar {`]
        : [
            `/// Returns the ${spec.name} grammar.`,
            `pub fn ${zId}() *const engine.Grammar {`,
          ]),
      `    return &${zVar}_grammar;`,
      "}",
    );
  }

  return runFormatter(["zig", "fmt", "--stdin"], lines.join("\n") + "\n");
}

function renderZigRegistry(): string {
  const lines: string[] = [
    HEADER,
    "",
    'const engine = @import("../engine.zig");',
    "",
    'const grammars = @import("grammars.zig");',
    "",
  ];

  for (const lang of ALL_LANGS) {
    const id = zigIdent(lang.name);
    lines.push(`pub const ${id} = grammars.${id};`);
  }

  lines.push(
    "",
    `const all_grammars = [${ALL_LANGS.length}]engine.Grammar{`,
  );
  for (const lang of ALL_LANGS) {
    lines.push(`    ${zigIdent(lang.name)}().*,`);
  }
  lines.push(
    "};",
    "",
    "const all_registry: engine.Registry = engine.Registry.initComptime(&all_grammars);",
    "",
    "/// Returns an immutable Registry containing every built-in language and alias.",
    "pub fn all() *const engine.Registry {",
    "    return &all_registry;",
    "}",
    "",
    "/// Sorted canonical names of all built-in languages.",
    "pub const names: []const [:0]const u8 = &.{",
  );
  for (const lang of ALL_LANGS) {
    lines.push(`    ${JSON.stringify(lang.name)},`);
  }
  lines.push("};");

  return runFormatter(["zig", "fmt", "--stdin"], lines.join("\n") + "\n");
}

function renderZigDetect(): string {
  const fmtHits = (hits: readonly DetectHit[] | undefined): string =>
    `&.{ ${(hits ?? []).map(([l, p]) => `.{ .lang = ${DETECT_LANG_ID[l]}, .pts = ${p} }`).join(", ")} }`;
  const fmtStrSlice = (arr: readonly string[] | undefined): string =>
    `&.{ ${(arr ?? []).map((s) => JSON.stringify(s)).join(", ")} }`;
  const fmtIdx = (idx: readonly number[]): string =>
    `[129]u8{ ${idx.join(", ")} }`;
  const lines: string[] = [
    HEADER,
    "",
    `pub const max_bytes: usize = ${DETECT_MAX_BYTES};`,
    `pub const min_score: i32 = ${DETECT_MIN_SCORE};`,
    `pub const lang_count: usize = ${DETECT_LANGS.length};`,
    "",
    `pub const lp_at_col0: u8 = ${DetectLinePrefixFlag.AtCol0};`,
    `pub const lp_not_repeat: u8 = ${DetectLinePrefixFlag.NotRepeat};`,
    "",
    "pub const line_wrap: u8 = 0;",
    "pub const line_key_sep: u8 = 1;",
    "pub const line_contains: u8 = 2;",
    "",
    `pub const lr_trim_key: u8 = ${DetectLineFlag.TrimKey};`,
    `pub const lr_space_or_eol: u8 = ${DetectLineFlag.SpaceOrEol};`,
    "",
    `pub const lang_names = [${DETECT_LANGS.length}][:0]const u8{ ${DETECT_LANGS.map((n) => JSON.stringify(n)).join(", ")} };`,
    "",
    "pub const Hit = struct { lang: usize, pts: i32 };",
    "pub const ShebangRule = struct { needle: []const u8, lang: [:0]const u8 };",
    "pub const PrefixRule = struct { prefix: []const u8, lang: [:0]const u8, fold: bool, contains: []const u8, any_of: []const []const u8 };",
    "pub const WrapRule = struct { open: u8, close: u8, hits: []const Hit };",
    "pub const LinePrefixRule = struct { prefix: []const u8, flags: u8, hits: []const Hit };",
    "pub const LineRule = struct { kind: u8, flags: u8, a: []const u8, b: []const u8, forbid: []const u8, hits: []const Hit, alt_hits: []const Hit };",
    "pub const WordRule = struct { word: []const u8, after: []const u8, before: []const u8, hits: []const Hit };",
    "pub const SymbolRule = struct { token: []const u8, advance: usize, flag: u32, hits: []const Hit };",
    "pub const BoostRule = struct { req_flag: u32, src: usize, rival: usize, dst: usize, bonus: i32, win_tie: bool };",
    "",
    "pub const shebangs: []const ShebangRule = &.{",
    ...DETECT_SHEBANGS.map(
      (r) =>
        `    .{ .needle = ${JSON.stringify(r.needle)}, .lang = ${JSON.stringify(r.lang)} },`,
    ),
    "};",
    "",
    "pub const prefixes: []const PrefixRule = &.{",
    ...DETECT_PREFIXES.map(
      (r) =>
        `    .{ .prefix = ${JSON.stringify(r.prefix)}, .lang = ${JSON.stringify(r.lang)}, .fold = ${Boolean(r.fold)}, .contains = ${JSON.stringify(r.contains ?? "")}, .any_of = ${fmtStrSlice(r.anyOf)} },`,
    ),
    "};",
    "",
    "pub const wraps: []const WrapRule = &.{",
    ...DETECT_WRAPS.map(
      (r) => `    .{ .open = ${r.open}, .close = ${r.close}, .hits = ${fmtHits(r.hits)} },`,
    ),
    "};",
    "",
    `pub const line_prefix_idx = ${fmtIdx(COMPILED_DETECT.linePrefixes.idx)};`,
    "pub const line_prefixes: []const LinePrefixRule = &.{",
    ...COMPILED_DETECT.linePrefixes.items.map((r) => {
      const flags =
        (r.atCol0 ? DetectLinePrefixFlag.AtCol0 : 0) |
        (r.notRepeat ? DetectLinePrefixFlag.NotRepeat : 0);
      return `    .{ .prefix = ${JSON.stringify(r.prefix)}, .flags = ${flags}, .hits = ${fmtHits(r.hits)} },`;
    }),
    "};",
    "",
    "pub const line_rules: []const LineRule = &.{",
    ...DETECT_LINE_RULES.map((r) => {
      const flags =
        (r.trimKey ? DetectLineFlag.TrimKey : 0) |
        (r.spaceOrEol ? DetectLineFlag.SpaceOrEol : 0);
      return `    .{ .kind = ${r.kind}, .flags = ${flags}, .a = ${JSON.stringify(r.a)}, .b = ${JSON.stringify(r.b ?? "")}, .forbid = ${JSON.stringify(r.forbid ?? "")}, .hits = ${fmtHits(r.hits)}, .alt_hits = ${fmtHits(r.altHits)} },`;
    }),
    "};",
    "",
    `pub const word_idx = ${fmtIdx(COMPILED_DETECT.words.idx)};`,
    "pub const words: []const WordRule = &.{",
    ...COMPILED_DETECT.words.items.map(
      (r) =>
        `    .{ .word = ${JSON.stringify(r.word)}, .after = ${JSON.stringify(r.after ?? "")}, .before = ${JSON.stringify(r.before ?? "")}, .hits = ${fmtHits(r.hits)} },`,
    ),
    "};",
    "",
    `pub const symbol_idx = ${fmtIdx(COMPILED_DETECT.symbols.idx)};`,
    "pub const symbols: []const SymbolRule = &.{",
    ...COMPILED_DETECT.symbols.items.map(
      (r) =>
        `    .{ .token = ${JSON.stringify(r.token)}, .advance = ${r.advance ?? 1}, .flag = ${r.flag ?? 0}, .hits = ${fmtHits(r.hits)} },`,
    ),
    "};",
    "",
    "pub const boosts: []const BoostRule = &.{",
    ...DETECT_BOOSTS.map(
      (r) =>
        `    .{ .req_flag = ${r.reqFlag}, .src = ${DETECT_LANG_ID[r.src]}, .rival = ${DETECT_LANG_ID[r.rival]}, .dst = ${DETECT_LANG_ID[r.dst]}, .bonus = ${r.bonus}, .win_tie = ${Boolean(r.winTie)} },`,
    ),
    "};",
  ];
  return runFormatter(["zig", "fmt", "--stdin"], lines.join("\n") + "\n");
}

export function generateZig(encodedLangs: readonly EncodedLang[]): GeneratedFile[] {
  return [
    ["zig/src/generated/themes.zig", renderZigThemes()],
    ["zig/src/generated/grammars.zig", renderZigGrammars(encodedLangs)],
    ["zig/src/generated/lang.zig", renderZigRegistry()],
    ["zig/src/generated/detect.zig", renderZigDetect()],
  ];
}
