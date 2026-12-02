import { TOKEN_KIND_ID } from "../ir.ts";
import {
  DETECT_BIAS,
  DETECT_ENTRIES,
  DETECT_FEATS,
  DETECT_LANGS,
  DETECT_MAX_BYTES,
  DETECT_PREFIXES,
  DETECT_SHEBANGS,
} from "../detect.ts";
import { ALL_LANGS } from "../grammars.ts";
import { THEMES, TOKEN_KEYS } from "../../../themes/index.ts";
import { type EncodedBundle, escapeByteStr } from "../bytecode/encode.ts";
import {
  encodeEntryChunks,
  type GeneratedFile,
  HEADER,
  snakeCase,
} from "./common.ts";

const ZIG_HEADER = [HEADER, "// zig fmt: off"];

function zigThemeIdent(name: string): string {
  return name === "default" ? "default_theme" : snakeCase(name);
}

function zigIdent(name: string): string {
  return name === "asm" ? '@"asm"' : name;
}

function renderZigThemes(): string {
  const lines: string[] = [
    ...ZIG_HEADER,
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

  for (const pool of pools) {
    const id = `pool_${snakeCase(pool.id)}`;
    lines.push(
      "",
      `const ${id}: vm.CompiledPool = vm.compilePoolComptime(.{`,
      ...(pool.strings.length
        ? [`    .strings = &.{ ${pool.strings.map((s) => escapeByteStr(s)).join(", ")} },`]
        : []),
      ...(pool.masks.length
        ? [`    .masks = &.{ ${pool.masks.map((m) => escapeByteStr(m)).join(", ")} },`]
        : []),
      ...(pool.patCode.length
        ? [`    .pat_code = &.{ ${pool.patCode.join(", ")} },`]
        : []),
      ...(pool.ruleCode.length
        ? [`    .rule_code = &.{ ${pool.ruleCode.join(", ")} },`]
        : []),
      "});",
    );
  }

  const referencedBases = new Set(
    encodedLangs.map((e) => e.baseLang).filter((x): x is string => !!x),
  );

  for (const enc of encodedLangs) {
    const { spec, poolId, baseLang, startMode, embeds, code } = enc;
    const zVar = snakeCase(spec.name);
    const zId = zigIdent(zVar);
    if (baseLang) {
      const baseVar = snakeCase(baseLang);
      lines.push(
        "",
        `const ${zVar}_grammar: engine.Grammar = vm.makeVMGrammar(.{`,
        `    .name = ${JSON.stringify(spec.name)},`,
        ...(startMode ? [`    .start_mode = ${startMode},`] : []),
        `    .pool = ${baseVar}_spec.pool,`,
        `    .tables = ${baseVar}_spec.tables,`,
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
      if (embeds.length) {
        lines.push(
          `    .embeds = &.{ ${embeds.map((n) => zigIdent(snakeCase(n))).join(", ")} },`,
        );
      }
      lines.push(
        `    .code = &.{ ${code.join(", ")} },`,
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

function renderZigRegistry(): string {
  const lines: string[] = [
    ...ZIG_HEADER,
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

  return lines.join("\n") + "\n";
}

function renderZigDetect(): string {
  const lines: string[] = [
    ...ZIG_HEADER,
    "",
    `pub const max_bytes: usize = ${DETECT_MAX_BYTES};`,
    `pub const lang_count: usize = ${DETECT_LANGS.length};`,
    `pub const feat_count: usize = ${DETECT_FEATS.length};`,
    "",
    `pub const lang_names = [${DETECT_LANGS.length}][:0]const u8{ ${DETECT_LANGS.map((n) => JSON.stringify(n)).join(", ")} };`,
    `pub const lang_bias = [${DETECT_BIAS.length}]i16{ ${DETECT_BIAS.join(", ")} };`,
    "",
    "pub const ShebangRule = struct { needle: []const u8, lang: [:0]const u8 };",
    "pub const PrefixRule = struct { prefix: []const u8, lang: [:0]const u8, fold: bool };",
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
        `    .{ .prefix = ${JSON.stringify(r.prefix)}, .lang = ${JSON.stringify(r.lang)}, .fold = ${Boolean(r.fold)} },`,
    ),
    "};",
    "",
    'pub const entries: []const u8 = ""',
  ];
  const entryChunks = encodeEntryChunks(DETECT_ENTRIES, 64);
  for (let i = 0; i < entryChunks.length; i++) {
    const semi = i + 1 === entryChunks.length ? ";" : "";
    lines.push(`    ++ "${entryChunks[i]!}"${semi}`);
  }
  const pushNumArr = (decl: string, nums: readonly number[], perLine: number): void => {
    lines.push("", `${decl}{`);
    for (let i = 0; i < nums.length; i += perLine) {
      lines.push(`    ${nums.slice(i, i + perLine).join(", ")},`);
    }
    lines.push("};");
  };
  pushNumArr(
    `pub const feat_hash = [${DETECT_FEATS.length}]u32`,
    DETECT_FEATS.map((f) => f.hash),
    12,
  );
  pushNumArr(
    `pub const feat_off = [${DETECT_FEATS.length}]u16`,
    DETECT_FEATS.map((f) => f.off),
    24,
  );
  pushNumArr(
    `pub const feat_cnt = [${DETECT_FEATS.length}]u8`,
    DETECT_FEATS.map((f) => f.cnt),
    32,
  );
  return lines.join("\n") + "\n";
}

export function generateZig(bundle: EncodedBundle): GeneratedFile[] {
  return [
    ["zig/src/generated/themes.zig", renderZigThemes()],
    ["zig/src/generated/grammars.zig", renderZigGrammars(bundle)],
    ["zig/src/generated/lang.zig", renderZigRegistry()],
    ["zig/src/generated/detect.zig", renderZigDetect()],
  ];
}
