import { TOKEN_KIND_ID, type WordTableDef } from "../ir.ts";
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
import { camelCase, type GeneratedFile, HEADER, pascalCase } from "./common.ts";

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

function encodeWordTable(tbl: WordTableDef): string {
  const body = tbl.groups
    .map(([k, w]) => `${TOKEN_KIND_ID[k]} ${w}`)
    .join("\n");
  return tbl.foldCase ? `!${body}` : body;
}

function renderTSGrammars(bundle: EncodedBundle): string {
  const { pools, langs: encodedLangs } = bundle;
  const referencedBases = new Set(
    encodedLangs.map((e) => e.baseLang).filter((x): x is string => !!x),
  );
  const lines: string[] = [
    HEADER,
    "",
    'import type { Grammar } from "../engine.js";',
    'import { defineVMGrammar as G, oncePool as P } from "../vm/index.js";',
  ];

  // Share repeated masks and strings across group pools as pure module constants (tree-shakeable).
  const maskCounts = new Map<string, number>();
  const strCounts = new Map<string, number>();
  for (const pool of pools) {
    for (const m of pool.masks) maskCounts.set(m, (maskCounts.get(m) ?? 0) + 1);
    for (const s of pool.strings) strCounts.set(s, (strCounts.get(s) ?? 0) + 1);
  }
  const maskIds = new Map<string, string>();
  const maskDecls: string[] = [];
  for (const [m, cnt] of maskCounts) {
    const lit = escapeByteStr(m);
    if (cnt >= 2 && lit.length * (cnt - 1) > 14 + cnt * 3) {
      const id = `M${maskDecls.length}`;
      maskIds.set(m, id);
      maskDecls.push(`const ${id} = ${lit};`);
    }
  }
  const strIds = new Map<string, string>();
  const strDecls: string[] = [];
  for (const [s, cnt] of strCounts) {
    const lit = JSON.stringify(s);
    if (cnt >= 3 && lit.length * (cnt - 1) > 14 + cnt * 3) {
      const id = `S${strDecls.length}`;
      strIds.set(s, id);
      strDecls.push(`const ${id} = ${lit};`);
    }
  }
  if (maskDecls.length) lines.push("", ...maskDecls);
  if (strDecls.length) lines.push("", ...strDecls);

  for (const pool of pools) {
    const id = `pool${pascalCase(pool.id)}`;
    const args = [
      `[${pool.strings.map((s) => strIds.get(s) ?? JSON.stringify(s)).join(",")}]`,
      `[${pool.masks.map((m) => maskIds.get(m) ?? escapeByteStr(m)).join(",")}]`,
    ];
    const patB64 = pool.patCode.length
      ? JSON.stringify(Buffer.from(pool.patCode).toString("base64"))
      : undefined;
    const ruleB64 = pool.ruleCode.length
      ? JSON.stringify(Buffer.from(pool.ruleCode).toString("base64"))
      : undefined;
    if (ruleB64 !== undefined) {
      args.push(patB64 ?? '""', ruleB64);
    } else if (patB64 !== undefined) {
      args.push(patB64);
    }
    lines.push("", `const ${id} = /*@__PURE__*/ P(${args.join(",")});`);
  }

  const baseInfo = new Map<
    string,
    {
      readonly poolVar: string;
      readonly codeVar: string;
      readonly tablesVar?: string;
      readonly embedsVar?: string;
    }
  >();

  for (const enc of encodedLangs) {
    const { spec, poolId, baseLang, startMode, embeds, code } = enc;
    const fnName = camelCase(spec.name);
    const vis = spec.internal ? "const" : "export const";
    if (baseLang) {
      const info = baseInfo.get(baseLang)!;
      const args: string[] = [
        JSON.stringify(spec.name),
        info.poolVar,
        info.codeVar,
        info.tablesVar ?? "undefined",
        "undefined",
        info.embedsVar ?? "undefined",
        String(startMode),
      ];
      lines.push(
        ...(spec.internal ? [] : [`/** Returns the ${spec.name} grammar. */`]),
        `${vis} ${fnName}: () => Grammar = /*@__PURE__*/ G(${args.join(",")});`,
      );
      continue;
    }

    const poolVar = `pool${pascalCase(poolId)}`;
    const codeLit = JSON.stringify(Buffer.from(code).toString("base64"));
    const tablesLit =
      spec.tables.length === 0
        ? undefined
        : spec.tables.length === 1
          ? JSON.stringify(encodeWordTable(spec.tables[0]!))
          : `[${spec.tables.map((t) => JSON.stringify(encodeWordTable(t))).join(",")}]`;
    const aliasesLit = spec.aliases?.length
      ? JSON.stringify(spec.aliases.join(" "))
      : undefined;
    const embedsLit = embeds.length
      ? `() => [${embeds.map((n) => camelCase(n)).join(",")}]`
      : undefined;

    if (referencedBases.has(spec.name)) {
      const codeVar = `${fnName}Code`;
      const tablesVar = tablesLit !== undefined ? `${fnName}Tables` : undefined;
      const embedsVar = embedsLit !== undefined ? `${fnName}Embeds` : undefined;
      baseInfo.set(spec.name, { poolVar, codeVar, tablesVar, embedsVar });
      lines.push("", `const ${codeVar} = ${codeLit};`);
      if (tablesVar) lines.push(`const ${tablesVar} = ${tablesLit};`);
      if (embedsVar) lines.push(`const ${embedsVar} = ${embedsLit};`);
      const callArgs = [JSON.stringify(spec.name), poolVar, codeVar];
      if (embedsVar) {
        callArgs.push(tablesVar ?? "undefined", aliasesLit ?? "undefined", embedsVar);
      } else if (aliasesLit !== undefined) {
        callArgs.push(tablesVar ?? "undefined", aliasesLit);
      } else if (tablesVar) {
        callArgs.push(tablesVar);
      }
      lines.push(
        ...(spec.internal ? [] : [`/** Returns the ${spec.name} grammar. */`]),
        `${vis} ${fnName}: () => Grammar = /*@__PURE__*/ G(${callArgs.join(",")});`,
      );
      continue;
    }

    const args: string[] = [JSON.stringify(spec.name), poolVar, codeLit];
    if (embedsLit !== undefined) {
      args.push(tablesLit ?? "undefined", aliasesLit ?? "undefined", embedsLit);
    } else if (aliasesLit !== undefined) {
      args.push(tablesLit ?? "undefined", aliasesLit);
    } else if (tablesLit !== undefined) {
      args.push(tablesLit);
    }
    lines.push(
      ...(spec.internal ? [] : [`/** Returns the ${spec.name} grammar. */`]),
      `${vis} ${fnName}: () => Grammar = /*@__PURE__*/ G(${args.join(",")});`,
    );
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

function encodeAscii90(v: number): string {
  let out = "";
  let rem = v;
  while (rem >= 90) {
    out += "~";
    rem -= 90;
  }
  return out + String.fromCharCode(rem < 57 ? rem + 35 : rem + 36);
}

function renderTSDetect(): string {
  const n = DETECT_FEATS.length;
  const hashBytes: number[] = [];
  let prevHash = 0;
  let cntStr = "";
  let langStr = "";
  const weights: number[] = [];

  for (let i = 0; i < n; i++) {
    const f = DETECT_FEATS[i]!;
    let dh = ((f.hash >>> 0) - prevHash) >>> 0;
    prevHash = f.hash >>> 0;
    while (dh >= 0x80) {
      hashBytes.push((dh & 0x7f) | 0x80);
      dh >>>= 7;
    }
    hashBytes.push(dh);
    cntStr += encodeAscii90(f.cnt);

    const pairs = DETECT_ENTRIES.slice(f.off, f.off + f.cnt).sort(
      (a, b) => a.lang - b.lang,
    );
    let prevLang = -1;
    for (const p of pairs) {
      langStr += encodeAscii90(p.lang - prevLang - 1);
      prevLang = p.lang;
      weights.push(p.weight & 0xff);
    }
  }

  const hashB64 = Buffer.from(hashBytes).toString("base64");
  const weightB64 = Buffer.from(weights).toString("base64");
  const lines: string[] = [
    HEADER,
    "",
    `export const DETECT_MAX_BYTES = ${DETECT_MAX_BYTES};`,
    `export const DETECT_LANG_COUNT = ${DETECT_LANGS.length};`,
    `export const DETECT_FEAT_COUNT = ${n};`,
    "",
    `export const DETECT_LANG_NAMES: readonly string[] = [${DETECT_LANGS.map((l) => JSON.stringify(l)).join(", ")}];`,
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
    `export const DETECT_HASH_B64 = ${JSON.stringify(hashB64)};`,
    `export const DETECT_CNT_STR = ${JSON.stringify(cntStr)};`,
    `export const DETECT_LANG_STR = ${JSON.stringify(langStr)};`,
    `export const DETECT_WEIGHT_B64 = ${JSON.stringify(weightB64)};`,
  ];
  return lines.join("\n") + "\n";
}

export function generateTS(bundle: EncodedBundle): GeneratedFile[] {
  return [
    ["js/src/generated/themes.ts", renderTSThemes()],
    ["js/src/generated/grammars.ts", renderTSGrammars(bundle)],
    ["js/src/generated/lang.ts", renderTSRegistry()],
    ["js/src/generated/detect.ts", renderTSDetect()],
  ];
}
