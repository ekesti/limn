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
  const fmtHits = (hits: readonly DetectHit[] | undefined): string =>
    `[${(hits ?? []).map(([l, p]) => `[${DETECT_LANG_ID[l]}, ${p}]`).join(", ")}]`;
  const fmtStrSlice = (arr: readonly string[] | undefined): string =>
    `[${(arr ?? []).map((s) => JSON.stringify(s)).join(", ")}]`;
  const lines: string[] = [
    HEADER,
    "",
    `export const DETECT_MAX_BYTES = ${DETECT_MAX_BYTES};`,
    `export const DETECT_MIN_SCORE = ${DETECT_MIN_SCORE};`,
    `export const DETECT_LANG_COUNT = ${DETECT_LANGS.length};`,
    "",
    `export const LP_AT_COL0 = ${DetectLinePrefixFlag.AtCol0};`,
    `export const LP_NOT_REPEAT = ${DetectLinePrefixFlag.NotRepeat};`,
    "",
    "export const LINE_WRAP = 0;",
    "export const LINE_KEY_SEP = 1;",
    "export const LINE_CONTAINS = 2;",
    "",
    `export const LR_TRIM_KEY = ${DetectLineFlag.TrimKey};`,
    `export const LR_SPACE_OR_EOL = ${DetectLineFlag.SpaceOrEol};`,
    "",
    `export const DETECT_LANG_NAMES: readonly string[] = [${DETECT_LANGS.map((n) => JSON.stringify(n)).join(", ")}];`,
    "",
    "export type DetectHits = ReadonlyArray<readonly [number, number]>;",
    "",
    "export const DETECT_SHEBANGS: ReadonlyArray<readonly [string, string]> = [",
    ...DETECT_SHEBANGS.map(
      (r) => `  [${JSON.stringify(r.needle)}, ${JSON.stringify(r.lang)}],`,
    ),
    "];",
    "",
    "export const DETECT_PREFIXES: ReadonlyArray<readonly [string, string, boolean, string, readonly string[]]> = [",
    ...DETECT_PREFIXES.map(
      (r) =>
        `  [${JSON.stringify(r.prefix)}, ${JSON.stringify(r.lang)}, ${Boolean(r.fold)}, ${JSON.stringify(r.contains ?? "")}, ${fmtStrSlice(r.anyOf)}],`,
    ),
    "];",
    "",
    "export const DETECT_WRAPS: ReadonlyArray<readonly [number, number, DetectHits]> = [",
    ...DETECT_WRAPS.map(
      (r) => `  [${r.open}, ${r.close}, ${fmtHits(r.hits)}],`,
    ),
    "];",
    "",
    `export const DETECT_LINE_PREFIX_IDX = new Uint8Array([${COMPILED_DETECT.linePrefixes.idx.join(", ")}]);`,
    "export const DETECT_LINE_PREFIXES: ReadonlyArray<readonly [string, number, DetectHits]> = [",
    ...COMPILED_DETECT.linePrefixes.items.map((r) => {
      const flags =
        (r.atCol0 ? DetectLinePrefixFlag.AtCol0 : 0) |
        (r.notRepeat ? DetectLinePrefixFlag.NotRepeat : 0);
      return `  [${JSON.stringify(r.prefix)}, ${flags}, ${fmtHits(r.hits)}],`;
    }),
    "];",
    "",
    "export const DETECT_LINE_RULES: ReadonlyArray<readonly [number, number, string, string, string, DetectHits, DetectHits]> = [",
    ...DETECT_LINE_RULES.map((r) => {
      const flags =
        (r.trimKey ? DetectLineFlag.TrimKey : 0) |
        (r.spaceOrEol ? DetectLineFlag.SpaceOrEol : 0);
      return `  [${r.kind}, ${flags}, ${JSON.stringify(r.a)}, ${JSON.stringify(r.b ?? "")}, ${JSON.stringify(r.forbid ?? "")}, ${fmtHits(r.hits)}, ${fmtHits(r.altHits)}],`;
    }),
    "];",
    "",
    `export const DETECT_WORD_IDX = new Uint8Array([${COMPILED_DETECT.words.idx.join(", ")}]);`,
    "export const DETECT_WORDS: ReadonlyArray<readonly [string, string, string, DetectHits]> = [",
    ...COMPILED_DETECT.words.items.map(
      (r) =>
        `  [${JSON.stringify(r.word)}, ${JSON.stringify(r.after ?? "")}, ${JSON.stringify(r.before ?? "")}, ${fmtHits(r.hits)}],`,
    ),
    "];",
    "",
    `export const DETECT_SYMBOL_IDX = new Uint8Array([${COMPILED_DETECT.symbols.idx.join(", ")}]);`,
    "export const DETECT_SYMBOLS: ReadonlyArray<readonly [string, number, number, DetectHits]> = [",
    ...COMPILED_DETECT.symbols.items.map(
      (r) =>
        `  [${JSON.stringify(r.token)}, ${r.advance ?? 1}, ${r.flag ?? 0}, ${fmtHits(r.hits)}],`,
    ),
    "];",
    "",
    "export const DETECT_BOOSTS: ReadonlyArray<readonly [number, number, number, number, number, boolean]> = [",
    ...DETECT_BOOSTS.map(
      (r) =>
        `  [${r.reqFlag}, ${DETECT_LANG_ID[r.src]}, ${DETECT_LANG_ID[r.rival]}, ${DETECT_LANG_ID[r.dst]}, ${r.bonus}, ${Boolean(r.winTie)}],`,
    ),
    "];",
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
