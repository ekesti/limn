import { TOKEN_KIND_ID } from "../dsl/ir.ts";
import {
  DETECT_BIAS,
  DETECT_ENTRIES,
  DETECT_FEATS,
  DETECT_LANGS,
  DETECT_MAX_BYTES,
  DETECT_PREFIXES,
  DETECT_SHEBANGS,
} from "../../../grammars/detect.ts";
import { ALL_LANGS } from "../../../grammars/index.ts";
import { THEMES, TOKEN_KEYS } from "../../../themes/index.ts";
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
  const lines: string[] = [
    HEADER,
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
    "pub const Weight = struct { lang: u8, weight: i8 };",
    "pub const Feat = struct { key: []const u8, off: u32, cnt: u8 };",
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
    `pub const entries = [${DETECT_ENTRIES.length}]Weight{`,
  ];
  for (let i = 0; i < DETECT_ENTRIES.length; i += 8) {
    const chunk = DETECT_ENTRIES.slice(i, i + 8)
      .map((e) => `.{ .lang = ${e.lang}, .weight = ${e.weight} }`)
      .join(", ");
    lines.push(`    ${chunk},`);
  }
  lines.push("};", "", `pub const feats = [${DETECT_FEATS.length}]Feat{`);
  for (const f of DETECT_FEATS) {
    lines.push(
      `    .{ .key = ${JSON.stringify(f.key)}, .off = ${f.off}, .cnt = ${f.cnt} },`,
    );
  }
  lines.push("};");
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
