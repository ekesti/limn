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
import type { EncodedLang } from "../bytecode/encode.ts";
import { camelCase, type GeneratedFile, HEADER } from "./common.ts";

function tsThemeIdent(name: string): string {
  return name === "default" ? "defaultTheme" : camelCase(name);
}

function renderTSThemes(): string {
  const lines: string[] = [
    HEADER,
    "",
    'import type { Theme } from "../theme.js";',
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

function renderTSGrammars(encodedLangs: readonly EncodedLang[]): string {
  const lines: string[] = [
    HEADER,
    "",
    'import type { Grammar } from "../engine.js";',
    'import { buildVMGrammar, onceGrammar } from "../vm/index.js";',
  ];

  for (const enc of encodedLangs) {
    const { spec, strings, masks, embeds, patCode, code } = enc;
    const fnName = camelCase(spec.name);
    const vis = spec.internal ? "const" : "export const";
    lines.push(
      "",
      ...(spec.internal ? [] : [`/** Returns the ${spec.name} grammar. */`]),
      `${vis} ${fnName}: () => Grammar = /*@__PURE__*/ onceGrammar(() => buildVMGrammar({`,
      `  name: ${JSON.stringify(spec.name)},`,
    );
    if (spec.aliases?.length) {
      lines.push(
        `  aliases: [${spec.aliases.map((a) => JSON.stringify(a)).join(", ")}],`,
      );
    }
    if (spec.tables.length) {
      const tbls = spec.tables
        .map((tbl) => {
          const g = tbl.groups
            .map(
              ([k, w]) =>
                `{ kind: ${TOKEN_KIND_ID[k]}, words: ${JSON.stringify(w)} }`,
            )
            .join(", ");
          return `{ foldCase: ${!!tbl.foldCase}, groups: [${g}] }`;
        })
        .join(", ");
      lines.push(`  tables: [${tbls}],`);
    }
    if (strings.length) {
      lines.push(`  strings: [${strings.map((s) => JSON.stringify(s)).join(", ")}],`);
    }
    if (masks.length) {
      lines.push(`  masks: [${masks.map((m) => JSON.stringify(m)).join(", ")}],`);
    }
    if (embeds.length) {
      lines.push(`  embeds: [${embeds.map((n) => camelCase(n)).join(", ")}],`);
    }
    if (patCode.length) {
      lines.push(`  patCode: [${patCode.join(",")}],`);
    }
    lines.push(`  code: [${code.join(",")}],`, "}));");
  }

  return lines.join("\n") + "\n";
}

function renderTSRegistry(): string {
  const names = ALL_LANGS.map((l) => l.name).sort();
  const lines: string[] = [
    HEADER,
    "",
    'import { Registry } from "../engine.js";',
    "import {",
    ...names.map((n) => `  ${n},`),
    '} from "./grammars.js";',
    "",
    "export {",
    ...names.map((n) => `  ${n},`),
    '} from "./grammars.js";',
  ];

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

function renderTSDetect(): string {
  const keys = DETECT_FEATS.map((f) => f.key).join("\n");
  const counts = DETECT_FEATS.map((f) => f.cnt);
  const entryLangs = DETECT_ENTRIES.map((e) => e.lang);
  const entryWeights = DETECT_ENTRIES.map((e) => e.weight);
  const lines: string[] = [
    HEADER,
    "",
    `export const DETECT_MAX_BYTES = ${DETECT_MAX_BYTES};`,
    `export const DETECT_LANG_COUNT = ${DETECT_LANGS.length};`,
    `export const DETECT_FEAT_COUNT = ${DETECT_FEATS.length};`,
    "",
    `export const DETECT_LANG_NAMES: readonly string[] = [${DETECT_LANGS.map((n) => JSON.stringify(n)).join(", ")}];`,
    `export const DETECT_LANG_BIAS = new Int16Array([${DETECT_BIAS.join(", ")}]);`,
    "",
    "export const DETECT_SHEBANGS: ReadonlyArray<readonly [string, string]> = [",
    ...DETECT_SHEBANGS.map(
      (r) => `  [${JSON.stringify(r.needle)}, ${JSON.stringify(r.lang)}],`,
    ),
    "];",
    "",
    "export const DETECT_PREFIXES: ReadonlyArray<readonly [string, string, boolean]> = [",
    ...DETECT_PREFIXES.map(
      (r) =>
        `  [${JSON.stringify(r.prefix)}, ${JSON.stringify(r.lang)}, ${Boolean(r.fold)}],`,
    ),
    "];",
    "",
    `export const DETECT_FEAT_KEYS: readonly string[] = ${JSON.stringify(keys)}.split("\\n");`,
    `export const DETECT_FEAT_COUNTS = new Uint8Array([${counts.join(",")}]);`,
    `export const DETECT_ENTRY_LANGS = new Uint8Array([${entryLangs.join(",")}]);`,
    `export const DETECT_ENTRY_WEIGHTS = new Int8Array([${entryWeights.join(",")}]);`,
  ];
  return lines.join("\n") + "\n";
}

export function generateTS(encodedLangs: readonly EncodedLang[]): GeneratedFile[] {
  return [
    ["js/src/generated/themes.ts", renderTSThemes()],
    ["js/src/generated/grammars.ts", renderTSGrammars(encodedLangs)],
    ["js/src/generated/lang.ts", renderTSRegistry()],
    ["js/src/generated/detect.ts", renderTSDetect()],
  ];
}
