import { ALL_LANGS, CODE_LANGS, type InterpolationKind } from "../langs.ts";
import { THEMES, TOKEN_KEYS } from "../themes.ts";
import { camelCase, type GeneratedFile, HEADER, pascalCase } from "./common.ts";

const TS_INTERP_NAMES: Readonly<Record<InterpolationKind, string>> = {
  dollarBrace: '"dollarBrace"',
  hashBrace: '"hashBrace"',
  backslashParen: '"backslashParen"',
};

const TS_LANG_MODULES: Readonly<Record<string, string>> = {
  c: "./clike.js",
  cpp: "./clike.js",
  cs: "./clike.js",
  glsl: "./clike.js",
  rs: "./clike.js",
  zig: "./clike.js",
  php: "./clike.js",
  rb: "./scripting.js",
  lua: "./scripting.js",
  nix: "./scripting.js",
  py: "./python.js",
  js: "./js.js",
  ts: "./js.js",
  jsx: "./js.js",
  tsx: "./js.js",
  json: "./json.js",
  yaml: "./yaml.js",
  toml: "./config.js",
  ini: "./config.js",
  cmake: "./config.js",
  nginx: "./config.js",
  html: "./html.js",
  xml: "./html.js",
  vue: "./html.js",
  svelte: "./html.js",
  astro: "./html.js",
  css: "./css.js",
  scss: "./css.js",
  md: "./markdown.js",
  tex: "./docs.js",
  typst: "./docs.js",
  mermaid: "./docs.js",
  bash: "./shell.js",
  docker: "./shell.js",
  make: "./shell.js",
  diff: "./formats.js",
  http: "./formats.js",
  regex: "./formats.js",
  plain: "./formats.js",
  powershell: "./terminal.js",
  bat: "./terminal.js",
  asm: "./terminal.js",
  log: "./terminal.js",
};

function tsThemeIdent(name: string): string {
  return name === "default" ? "defaultTheme" : camelCase(name);
}

function renderTSThemes(): string {
  const lines: string[] = [
    HEADER,
    "",
    'import type { Theme } from "./index.js";',
  ];

  for (const th of THEMES) {
    const id = tsThemeIdent(th.name);
    lines.push(
      "",
      `/** ${th.doc} */`,
      `export const ${id}: Theme = {`,
      `  name: ${JSON.stringify(th.name)},`,
      `  scheme: ${JSON.stringify(th.scheme)},`,
      `  bg: ${JSON.stringify(th.bg)},`,
      `  fg: ${JSON.stringify(th.fg)},`,
      `  numbers: ${JSON.stringify(th.numbers)},`,
      "  tokens: [",
      '    "",',
    );
    for (const key of TOKEN_KEYS) {
      lines.push(`    ${JSON.stringify(th.tokens[key])},`);
    }
    lines.push("  ],", "};");
  }

  const sortedNames = THEMES.map((t) => t.name).sort();
  lines.push(
    "",
    "/** Sorted list of all built-in theme names. */",
    "export const NAMES: readonly string[] = [",
  );
  for (const name of sortedNames) {
    lines.push(`  ${JSON.stringify(name)},`);
  }
  lines.push("];", "");

  lines.push(
    "/** Returns all built-in theme names in sorted order. */",
    "export function names(): string[] {",
    "  return [...NAMES];",
    "}",
    "",
    "/** Looks up a built-in theme by name (case-insensitive, trimmed). */",
    "export function byName(name: string): Theme | undefined {",
    "  switch (name.trim().toLowerCase()) {",
  );
  for (const th of THEMES) {
    lines.push(
      `    case ${JSON.stringify(th.name)}:`,
      `      return ${tsThemeIdent(th.name)};`,
    );
  }
  lines.push("    default:", "      return undefined;", "  }", "}");

  return lines.join("\n") + "\n";
}

function renderTSLangs(): string {
  const hookFree = CODE_LANGS.filter((l) => !l.hasCustomHook);
  const lines: string[] = [
    HEADER,
    "",
    'import type { Grammar } from "../engine.js";',
    'import { buildCodeGrammar, type CodeConfig, onceGrammar } from "./code.js";',
  ];

  for (const lang of CODE_LANGS) {
    lines.push(
      "",
      `export const spec${pascalCase(lang.name)}: CodeConfig = {`,
      `  name: ${JSON.stringify(lang.name)},`,
    );
    if (lang.aliases?.length) {
      lines.push(
        `  aliases: [${lang.aliases.map((a) => JSON.stringify(a)).join(", ")}],`,
      );
    }
    if (lang.keywords)
      lines.push(`  keywords: ${JSON.stringify(lang.keywords)},`);
    if (lang.types) lines.push(`  types: ${JSON.stringify(lang.types)},`);
    if (lang.constants)
      lines.push(`  constants: ${JSON.stringify(lang.constants)},`);
    if (lang.typeAfterKeywords) {
      lines.push(
        `  typeAfterKeywords: ${JSON.stringify(lang.typeAfterKeywords)},`,
      );
    }
    if (lang.caseInsensitive) lines.push("  caseInsensitive: true,");
    if (lang.lineComments?.length) {
      lines.push(
        `  lineComments: [${lang.lineComments.map((c) => JSON.stringify(c)).join(", ")}],`,
      );
    }
    if (lang.blockComment) {
      lines.push(
        `  blockComment: [${JSON.stringify(lang.blockComment[0])}, ${JSON.stringify(lang.blockComment[1])}],`,
      );
    }
    if (lang.nestedBlockComments) lines.push("  nestedBlockComments: true,");
    if (lang.quotes) lines.push(`  quotes: ${JSON.stringify(lang.quotes)},`);
    if (lang.multilineQuotes) {
      lines.push(`  multilineQuotes: ${JSON.stringify(lang.multilineQuotes)},`);
    }
    if (lang.rawQuotes)
      lines.push(`  rawQuotes: ${JSON.stringify(lang.rawQuotes)},`);
    if (lang.tripleQuotes) lines.push("  tripleQuotes: true,");
    if (lang.stringEscapes) lines.push("  stringEscapes: true,");
    if (lang.interpolation) {
      lines.push(
        `  interpolation: { kind: ${TS_INTERP_NAMES[lang.interpolation.kind]}, quotes: ${JSON.stringify(lang.interpolation.quotes)} },`,
      );
    }
    if (lang.typeAfterArrow) lines.push("  typeAfterArrow: true,");
    if (lang.bangMacros) lines.push("  bangMacros: true,");
    if (lang.identStartExtra)
      lines.push(`  identStartExtra: ${JSON.stringify(lang.identStartExtra)},`);
    if (lang.identContExtra)
      lines.push(`  identContExtra: ${JSON.stringify(lang.identContExtra)},`);
    if (lang.prefixIdent) {
      const cont = lang.prefixIdent.contExtra
        ? `, contExtra: ${JSON.stringify(lang.prefixIdent.contExtra)}`
        : "";
      lines.push(
        `  prefixIdent: { prefixes: ${JSON.stringify(lang.prefixIdent.prefixes)}${cont} },`,
      );
    }
    lines.push("};");
  }

  for (const lang of hookFree) {
    const id = pascalCase(lang.name);
    lines.push(
      "",
      `/** Returns the ${lang.name} grammar. */`,
      `export const ${lang.name}: () => Grammar = /*@__PURE__*/ onceGrammar(() =>`,
      `  buildCodeGrammar(spec${id}),`,
      ");",
    );
  }

  return lines.join("\n") + "\n";
}

function renderTSRegistry(): string {
  const byMod = new Map<string, string[]>();
  for (const lang of ALL_LANGS) {
    const mod = TS_LANG_MODULES[lang.name] ?? "./specs_gen.js";
    const list = byMod.get(mod) ?? [];
    list.push(lang.name);
    byMod.set(mod, list);
  }

  const modEntries = [...byMod.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  );
  const lines: string[] = [
    HEADER,
    "",
    'import { Registry } from "../engine.js";',
  ];

  for (const [mod, names] of modEntries) {
    const sorted = [...names].sort();
    if (sorted.length <= 4) {
      lines.push(
        `import { ${sorted.join(", ")} } from ${JSON.stringify(mod)};`,
      );
    } else {
      lines.push("import {");
      for (const n of sorted) {
        lines.push(`  ${n},`);
      }
      lines.push(`} from ${JSON.stringify(mod)};`);
    }
  }

  lines.push("");
  for (const [mod, names] of modEntries) {
    const sorted = [...names].sort();
    if (sorted.length <= 4) {
      lines.push(
        `export { ${sorted.join(", ")} } from ${JSON.stringify(mod)};`,
      );
    } else {
      lines.push("export {");
      for (const n of sorted) {
        lines.push(`  ${n},`);
      }
      lines.push(`} from ${JSON.stringify(mod)};`);
    }
  }

  lines.push(
    "",
    "let allReg: Registry | undefined;",
    "",
    "/** Returns an immutable Registry containing every built-in language and alias. */",
    "export function all(): Registry {",
    "  if (allReg === undefined) {",
    "    allReg = new Registry([",
  );
  for (const lang of ALL_LANGS) {
    lines.push(`      ${lang.name}(),`);
  }
  lines.push(
    "    ]);",
    "  }",
    "  return allReg;",
    "}",
    "",
    "/** Returns sorted canonical names of all built-in languages. */",
    "export function names(): string[] {",
    "  return all().names();",
    "}",
  );

  return lines.join("\n") + "\n";
}

export function generateTS(): GeneratedFile[] {
  return [
    ["js/src/theme/generated.ts", renderTSThemes()],
    ["js/src/lang/specs_gen.ts", renderTSLangs()],
    ["js/src/lang/index.ts", renderTSRegistry()],
  ];
}
