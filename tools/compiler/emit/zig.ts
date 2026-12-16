import { TOKEN_KEYS, type ThemeSpec } from "../../../themes/index.ts";
import type { CompressedWordTable, EncodedBundle } from "../bytecode/encode.ts";
import type { DetectData } from "../detect.ts";
import { type LangMeta, TOKEN_KIND_ID } from "../ir.ts";
import {
  chunkNums,
  type CompileInput,
  encodeByteChunks,
  encodeEntryChunks,
  escapeByteStr,
  escapeUtf8ByteStr,
  type GeneratedFile,
  HEADER,
  referencedBaseLangs,
  resolveThemeStyles,
  snakeCase,
  STYLE_BOLD,
  STYLE_ITALIC,
  STYLE_UNDERLINE,
} from "./common.ts";

const ZIG_HEADER = [HEADER, "// zig fmt: off"];

function zigIdent(name: string): string {
  const snaked = snakeCase(name);
  return snaked === "asm" ? '@"asm"' : snaked;
}

function renderZigThemes(themes: readonly ThemeSpec[]): string {
  const lines: string[] = [
    ...ZIG_HEADER,
    "",
    'const std = @import("std");',
    'const types = @import("../theme.zig");',
    "",
    "pub const ColorScheme = types.ColorScheme;",
    "pub const Rgb = types.Rgb;",
    "pub const Color = types.Color;",
    "pub const FontStyle = types.FontStyle;",
    "pub const Palette = types.Palette;",
    "pub const StylePalette = types.StylePalette;",
    "pub const Theme = types.Theme;",
    "pub const parseHexRgb = types.parseHexRgb;",
  ];

  for (const th of themes) {
    const id = snakeCase(th.name);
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
    const styles = resolveThemeStyles(th);
    lines.push("    },", "    .styles = .{");
    for (const bits of styles) {
      if (bits === 0) {
        lines.push("        FontStyle.none,");
      } else {
        const fields: string[] = [];
        if (bits & STYLE_BOLD) fields.push(".bold = true");
        if (bits & STYLE_ITALIC) fields.push(".italic = true");
        if (bits & STYLE_UNDERLINE) fields.push(".underline = true");
        lines.push(`        .{ ${fields.join(", ")} },`);
      }
    }
    lines.push("    },", "};");
  }

  const sortedNames = themes.map((t) => t.name).sort();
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
  for (const th of themes) {
    lines.push(`    &${snakeCase(th.name)},`);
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

  return lines.join("\n") + "\n";
}

function renderZigGrammars(bundle: EncodedBundle): string {
  const { pools, langs: encodedLangs } = bundle;
  const lines: string[] = [
    ...ZIG_HEADER,
    "",
    'const engine = @import("../engine.zig");',
    'const vm = @import("../vm.zig");',
  ];

  const zigByteLines = (bytes: readonly number[], fieldPrefix: string): string[] => {
    const chunks = encodeByteChunks(bytes, 96);
    if (chunks.length === 0) return [`${fieldPrefix}"",`];
    if (chunks.length === 1) return [`${fieldPrefix}"${chunks[0]!}",`];
    return [
      `${fieldPrefix}""`,
      ...chunks.map((c, idx) => `        ++ "${c}"${idx + 1 === chunks.length ? "," : ""}`),
    ];
  };

  for (const pool of pools) {
    const id = `pool_${snakeCase(pool.id)}`;
    lines.push(
      "",
      `const ${id}: vm.CompiledPool = vm.compilePoolComptime(.{`,
      ...(pool.strings.length
        ? [`    .strings = &.{ ${pool.strings.map((s) => escapeUtf8ByteStr(s)).join(", ")} },`]
        : []),
      ...(pool.masks.length
        ? [`    .masks = &.{ ${pool.masks.map((m) => escapeByteStr(m)).join(", ")} },`]
        : []),
      ...(pool.patCode.length
        ? zigByteLines(pool.patCode, "    .pat_code = ")
        : []),
      "});",
    );
  }

  const referencedBases = referencedBaseLangs(encodedLangs);

  const emitZigTables = (tables: readonly CompressedWordTable[]): void => {
    if (!tables.length) return;
    lines.push("    .tables = &.{");
    for (const tbl of tables) {
      const base = tbl.base > 0 ? `.base = ${tbl.base}, ` : "";
      const grp = tbl.groups
        .map(
          ([k, w]) =>
            `.{ .kind = @enumFromInt(${TOKEN_KIND_ID[k]}), .words = ${JSON.stringify(w)} }`,
        )
        .join(", ");
      lines.push(
        `        .{ .fold_case = ${tbl.foldCase}, ${base}.groups = &.{ ${grp} } },`,
      );
    }
    lines.push("    },");
  };

  for (const enc of encodedLangs) {
    const { spec, tables, hasOwnTables, poolId, baseLang, startMode, embeds, code } = enc;
    const zVar = snakeCase(spec.name);
    const zId = zigIdent(spec.name);
    if (baseLang) {
      const baseVar = snakeCase(baseLang);
      lines.push(
        "",
        `const ${zVar}_grammar: engine.Grammar = vm.makeVMGrammar(.{`,
        `    .name = ${JSON.stringify(spec.name)},`,
        ...(spec.aliases?.length
          ? [`    .aliases = &.{ ${spec.aliases.map((a) => JSON.stringify(a)).join(", ")} },`]
          : []),
        ...(startMode ? [`    .start_mode = ${startMode},`] : []),
        `    .pool = ${baseVar}_spec.pool,`,
      );
      if (hasOwnTables) {
        emitZigTables(tables);
      } else {
        lines.push(`    .tables = ${baseVar}_spec.tables,`);
      }
      lines.push(
        `    .embeds = ${baseVar}_spec.embeds,`,
        `    .code = ${baseVar}_spec.code,`,
        "});",
      );
    } else {
      const isBase = referencedBases.has(spec.name);
      lines.push(
        "",
        isBase
          ? `const ${zVar}_spec: vm.VMSpec = .{`
          : `const ${zVar}_grammar: engine.Grammar = vm.makeVMGrammar(.{`,
        `    .name = ${JSON.stringify(spec.name)},`,
        `    .pool = &pool_${snakeCase(poolId)},`,
      );
      if (spec.aliases?.length) {
        lines.push(
          `    .aliases = &.{ ${spec.aliases.map((a) => JSON.stringify(a)).join(", ")} },`,
        );
      }
      emitZigTables(tables);
      if (embeds.length) {
        lines.push(
          `    .embeds = &.{ ${embeds.map((n) => zigIdent(n)).join(", ")} },`,
        );
      }
      lines.push(
        ...zigByteLines(code, "    .code = "),
        isBase ? "};" : "});",
        ...(isBase
          ? [`const ${zVar}_grammar: engine.Grammar = vm.makeVMGrammar(${zVar}_spec);`]
          : []),
      );
    }
    lines.push(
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

  return lines.join("\n") + "\n";
}

function renderZigRegistry(publicLangs: readonly LangMeta[]): string {
  const lines: string[] = [
    ...ZIG_HEADER,
    "",
    'const engine = @import("../engine.zig");',
    "",
    'const grammars = @import("grammars.zig");',
    "",
  ];

  for (const lang of publicLangs) {
    const id = zigIdent(lang.name);
    lines.push(`pub const ${id} = grammars.${id};`);
  }

  lines.push(
    "",
    `const all_grammars = [${publicLangs.length}]engine.Grammar{`,
  );
  for (const lang of publicLangs) {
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
  for (const lang of publicLangs) {
    lines.push(`    ${JSON.stringify(lang.name)},`);
  }
  lines.push("};");

  return lines.join("\n") + "\n";
}

function renderZigDetect(detect: DetectData): string {
  const lines: string[] = [
    ...ZIG_HEADER,
    "",
    `pub const max_bytes: usize = ${detect.maxBytes};`,
    `pub const lang_count: usize = ${detect.langs.length};`,
    `pub const feat_count: usize = ${detect.feats.length};`,
    "",
    `pub const lang_names = [${detect.langs.length}][:0]const u8{ ${detect.langs.map((n) => JSON.stringify(n)).join(", ")} };`,
    `pub const lang_bias = [${detect.bias.length}]i16{ ${detect.bias.join(", ")} };`,
    "",
    "pub const ShebangRule = struct { needle: []const u8, lang: [:0]const u8 };",
    "pub const PrefixRule = struct { prefix: []const u8, lang: [:0]const u8, fold: bool };",
    "",
    "pub const shebangs: []const ShebangRule = &.{",
    ...detect.shebangs.map(
      (r) =>
        `    .{ .needle = ${JSON.stringify(r.needle)}, .lang = ${JSON.stringify(r.lang)} },`,
    ),
    "};",
    "",
    "pub const prefixes: []const PrefixRule = &.{",
    ...detect.prefixes.map(
      (r) =>
        `    .{ .prefix = ${JSON.stringify(r.prefix)}, .lang = ${JSON.stringify(r.lang)}, .fold = ${Boolean(r.fold)} },`,
    ),
    "};",
    "",
    'pub const entries: []const u8 = ""',
  ];
  const entryChunks = encodeEntryChunks(detect.entries, 64);
  for (let i = 0; i < entryChunks.length; i++) {
    const semi = i + 1 === entryChunks.length ? ";" : "";
    lines.push(`    ++ "${entryChunks[i]!}"${semi}`);
  }
  lines.push(
    "",
    `pub const feat_hash = [${detect.feats.length}]u32{`,
    ...chunkNums(detect.feats.map((f) => f.hash), 12, "    "),
    "};",
    "",
    `pub const feat_off = [${detect.feats.length + 1}]u16{`,
    ...chunkNums([...detect.feats.map((f) => f.off), detect.entries.length], 24, "    "),
    "};",
  );
  return lines.join("\n") + "\n";
}

export function generateZig(input: CompileInput): GeneratedFile[] {
  return [
    ["zig/src/generated/themes.zig", renderZigThemes(input.themes)],
    ["zig/src/generated/grammars.zig", renderZigGrammars(input.bundle)],
    ["zig/src/generated/lang.zig", renderZigRegistry(input.publicLangs)],
    ["zig/src/generated/detect.zig", renderZigDetect(input.detect)],
  ];
}
