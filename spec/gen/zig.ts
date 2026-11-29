import { ALL_LANGS, CODE_LANGS, type InterpolationKind } from "../langs.ts";
import { THEMES, TOKEN_KEYS } from "../themes.ts";
import {
  type GeneratedFile,
  HEADER,
  runFormatter,
  snakeCase,
} from "./common.ts";

const ZIG_INTERP_NAMES: Readonly<Record<InterpolationKind, string>> = {
  dollarBrace: ".dollar_brace",
  hashBrace: ".hash_brace",
  backslashParen: ".backslash_paren",
};

const ZIG_LANG_MODULES: Readonly<Record<string, string>> = {
  c: "clike",
  cpp: "clike",
  cs: "clike",
  glsl: "clike",
  rs: "clike",
  zig: "clike",
  php: "clike",
  rb: "scripting",
  lua: "scripting",
  nix: "scripting",
  py: "python",
  js: "js",
  ts: "js",
  jsx: "js",
  tsx: "js",
  json: "json",
  yaml: "yaml",
  toml: "config",
  ini: "config",
  cmake: "config",
  nginx: "config",
  html: "html",
  xml: "html",
  vue: "html",
  svelte: "html",
  astro: "html",
  css: "css",
  scss: "css",
  md: "markdown",
  tex: "docs",
  typst: "docs",
  mermaid: "docs",
  bash: "shell",
  docker: "shell",
  make: "shell",
  diff: "formats",
  http: "formats",
  regex: "formats",
  plain: "formats",
  powershell: "terminal",
  bat: "terminal",
  asm: "terminal",
  log: "terminal",
};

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
    'const types = @import("theme/types.zig");',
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

function renderZigLangs(): string {
  const hookFree = CODE_LANGS.filter((l) => !l.hasCustomHook);
  const lines: string[] = [
    HEADER,
    "",
    'const code = @import("code.zig");',
    'const engine = @import("../engine.zig");',
  ];

  for (const lang of CODE_LANGS) {
    lines.push(
      "",
      `pub const spec_${lang.name}: code.CodeConfig = .{`,
      `    .name = ${JSON.stringify(lang.name)},`,
    );
    if (lang.aliases?.length) {
      lines.push(
        `    .aliases = &.{ ${lang.aliases.map((a) => JSON.stringify(a)).join(", ")} },`,
      );
    }
    if (lang.keywords) lines.push(`    .keywords = ${JSON.stringify(lang.keywords)},`);
    if (lang.types) lines.push(`    .types = ${JSON.stringify(lang.types)},`);
    if (lang.constants) lines.push(`    .constants = ${JSON.stringify(lang.constants)},`);
    if (lang.typeAfterKeywords) {
      lines.push(`    .type_after_keywords = ${JSON.stringify(lang.typeAfterKeywords)},`);
    }
    if (lang.caseInsensitive) lines.push("    .case_insensitive = true,");
    if (lang.lineComments?.length) {
      lines.push(
        `    .line_comments = &.{ ${lang.lineComments.map((c) => JSON.stringify(c)).join(", ")} },`,
      );
    }
    if (lang.blockComment) {
      lines.push(
        `    .block_comment = .{ ${JSON.stringify(lang.blockComment[0])}, ${JSON.stringify(lang.blockComment[1])} },`,
      );
    }
    if (lang.nestedBlockComments) lines.push("    .nested_block_comments = true,");
    if (lang.quotes) lines.push(`    .quotes = ${JSON.stringify(lang.quotes)},`);
    if (lang.multilineQuotes) {
      lines.push(`    .multiline_quotes = ${JSON.stringify(lang.multilineQuotes)},`);
    }
    if (lang.rawQuotes) lines.push(`    .raw_quotes = ${JSON.stringify(lang.rawQuotes)},`);
    if (lang.tripleQuotes) lines.push("    .triple_quotes = true,");
    if (lang.stringEscapes) lines.push("    .string_escapes = true,");
    if (lang.interpolation) {
      lines.push(
        `    .interpolation = .{ .kind = ${ZIG_INTERP_NAMES[lang.interpolation.kind]}, .quotes = ${JSON.stringify(lang.interpolation.quotes)} },`,
      );
    }
    if (lang.typeAfterArrow) lines.push("    .type_after_arrow = true,");
    if (lang.bangMacros) lines.push("    .bang_macros = true,");
    if (lang.identStartExtra) {
      lines.push(`    .ident_start_extra = ${JSON.stringify(lang.identStartExtra)},`);
    }
    if (lang.identContExtra) {
      lines.push(`    .ident_cont_extra = ${JSON.stringify(lang.identContExtra)},`);
    }
    if (lang.prefixIdent) {
      const cont = lang.prefixIdent.contExtra
        ? `, .cont_extra = ${JSON.stringify(lang.prefixIdent.contExtra)}`
        : "";
      lines.push(
        `    .prefix_ident = .{ .prefixes = ${JSON.stringify(lang.prefixIdent.prefixes)}${cont} },`,
      );
    }
    lines.push("};");
  }

  for (const lang of hookFree) {
    lines.push(
      "",
      `const ${lang.name}_grammar: engine.Grammar = code.makeCodeGrammar(spec_${lang.name}, null);`,
      "",
      `/// Returns the ${lang.name} grammar.`,
      `pub fn ${lang.name}() *const engine.Grammar {`,
      `    return &${lang.name}_grammar;`,
      "}",
    );
  }

  return runFormatter(["zig", "fmt", "--stdin"], lines.join("\n") + "\n");
}

function renderZigRegistry(): string {
  const modsUsed = new Set<string>();
  const langMod = new Map<string, string>();
  for (const lang of ALL_LANGS) {
    const mod = ZIG_LANG_MODULES[lang.name] ?? "specs_gen";
    modsUsed.add(mod);
    langMod.set(lang.name, mod);
  }

  const sortedMods = [...modsUsed].sort();
  const lines: string[] = [
    HEADER,
    "",
    'const engine = @import("engine.zig");',
    "",
  ];

  for (const mod of sortedMods) {
    lines.push(`const mod_${mod} = @import("lang/${mod}.zig");`);
  }
  lines.push("");

  for (const lang of ALL_LANGS) {
    const id = zigIdent(lang.name);
    const mod = langMod.get(lang.name)!;
    lines.push(`pub const ${id} = mod_${mod}.${id};`);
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

export function generateZig(): GeneratedFile[] {
  return [
    ["zig/src/theme.zig", renderZigThemes()],
    ["zig/src/lang/specs_gen.zig", renderZigLangs()],
    ["zig/src/lang.zig", renderZigRegistry()],
  ];
}
