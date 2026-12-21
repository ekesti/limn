import { TOKEN_KEYS, type ThemeSpec } from "../../../themes/index.ts";
import type { CompressedWordTable, EncodedBundle } from "../bytecode/encode.ts";
import type { DetectData } from "../detect.ts";
import { LANG_GROUPS, type LangGroup, type LangMeta, TOKEN_KIND_ID } from "../ir.ts";
import {
  chunkNums,
  type CompileInput,
  encodeByteChunks,
  encodeEntryChunks,
  escapeByteStr,
  escapeRustStr,
  type GeneratedFile,
  HEADER,
  resolveThemeStyles,
  screamingSnake,
  snakeCase,
  STYLE_BOLD,
  STYLE_ITALIC,
  STYLE_UNDERLINE,
} from "./common.ts";

const RUST_KEYWORDS = new Set([
  "as", "async", "await", "break", "const", "continue", "crate", "dyn", "else", "enum", "extern",
  "false", "fn", "for", "if", "impl", "in", "let", "loop", "match", "mod", "move", "mut", "pub",
  "ref", "return", "self", "Self", "static", "struct", "super", "trait", "true", "type", "unsafe",
  "use", "where", "while",
]);

function rustIdent(name: string): string {
  const snaked = snakeCase(name);
  return RUST_KEYWORDS.has(snaked) ? `r#${snaked}` : snaked;
}

function rustCfgAttr(groups: readonly LangGroup[]): string {
  if (groups.length === 1) return `#[cfg(feature = "lang-${groups[0]!}")]`;
  const inner = groups.map((g) => `feature = "lang-${g}"`).join(", ");
  return `#[cfg(any(${inner}))]`;
}

function rustStyleExpr(bits: number): string {
  if (bits === 0) return "FontStyle::NONE";
  const parts: string[] = [];
  if (bits & STYLE_BOLD) parts.push("FontStyle::BOLD");
  if (bits & STYLE_ITALIC) parts.push("FontStyle::ITALIC");
  if (bits & STYLE_UNDERLINE) parts.push("FontStyle::UNDERLINE");
  return parts.reduce((acc, p) => (acc ? `${acc}.union(${p})` : p), "");
}

function renderRustThemes(themes: readonly ThemeSpec[]): string {
  const lines: string[] = [
    HEADER,
    "",
    "use std::borrow::Cow;",
    "",
    "use crate::theme::{Color, ColorScheme, FontStyle, Theme};",
  ];

  for (const th of themes) {
    const id = screamingSnake(th.name);
    const schemeVariant =
      th.scheme === "dark" ? "ColorScheme::Dark" : "ColorScheme::Light";
    lines.push(
      "",
      `/// ${th.doc}`,
      `pub static ${id}: Theme = Theme {`,
      `    name: Cow::Borrowed(${JSON.stringify(th.name)}),`,
      `    scheme: ${schemeVariant},`,
      `    bg: Color::new(${JSON.stringify(th.bg)}),`,
      `    fg: Color::new(${JSON.stringify(th.fg)}),`,
      `    numbers: Color::new(${JSON.stringify(th.numbers)}),`,
      "    tokens: [",
      "        Color::EMPTY,",
    );
    for (const key of TOKEN_KEYS) {
      lines.push(`        Color::new(${JSON.stringify(th.tokens[key])}),`);
    }
    const styles = resolveThemeStyles(th);
    lines.push("    ],", "    styles: [");
    for (const bits of styles) {
      lines.push(`        ${rustStyleExpr(bits)},`);
    }
    lines.push("    ],", "};");
  }

  const sortedNames = themes.map((t) => t.name).sort();
  lines.push(
    "",
    "/// Sorted list of all built-in theme names.",
    "pub const NAMES: &[&str] = &[",
  );
  for (const name of sortedNames) {
    lines.push(`    ${JSON.stringify(name)},`);
  }
  lines.push("];", "");

  lines.push(
    "/// Looks up a built-in theme by name (ASCII case-insensitive, trimmed).",
    "#[must_use]",
    "pub fn by_name(name: &str) -> Option<&'static Theme> {",
    "    let trimmed = name.trim();",
    "    let mut buf = [0u8; 32];",
    "    let len = trimmed.len();",
    "    if len == 0 || len > buf.len() {",
    "        return None;",
    "    }",
    "    for (i, b) in trimmed.bytes().enumerate() {",
    "        buf[i] = b.to_ascii_lowercase();",
    "    }",
    "    let lower = core::str::from_utf8(&buf[..len]).ok()?;",
    "    match lower {",
  );
  for (const th of themes) {
    lines.push(
      `        ${JSON.stringify(th.name)} => Some(&${screamingSnake(th.name)}),`,
    );
  }
  lines.push("        _ => None,", "    }", "}");

  return lines.join("\n") + "\n";
}

function renderRustGrammars(bundle: EncodedBundle): string {
  const { pools, langs: encodedLangs } = bundle;
  const lines: string[] = [
    HEADER,
    "",
    '#[cfg(feature = "__lang")]',
    "use std::sync::OnceLock;",
    "",
    '#[cfg(feature = "__lang")]',
    "use crate::Grammar;",
    '#[cfg(feature = "__lang")]',
    "use crate::vm;",
  ];

  const rustByteLines = (bytes: readonly number[], prefix: string, suffix: string): string[] => {
    const chunks = encodeByteChunks(bytes, 96);
    if (chunks.length === 0) return [`${prefix}b""${suffix}`];
    if (chunks.length === 1) return [`${prefix}b"${chunks[0]!}"${suffix}`];
    return [
      `${prefix}b"\\`,
      ...chunks.map((c) => `${c}\\`),
      `"${suffix}`,
    ];
  };

  for (const pool of pools) {
    const cfg = rustCfgAttr(pool.featureGroups);
    const id = `POOL_${screamingSnake(pool.id)}`;
    lines.push(
      "",
      cfg,
      `static ${id}: vm::Pool = vm::Pool::new(`,
      `    &[${pool.strings.map((s) => escapeRustStr(s)).join(", ")}],`,
      `    &[${pool.masks.map((m) => `b${escapeByteStr(m)}`).join(", ")}],`,
      ...rustByteLines(pool.patCode, "    ", ","),
      ");",
    );
  }

  const emitRustTables = (tables: readonly CompressedWordTable[]): void => {
    if (tables.length) {
      lines.push("    tables: &[");
      for (const tbl of tables) {
        const grp = tbl.groups
          .map(([k, w]) => `(${TOKEN_KIND_ID[k]}, ${JSON.stringify(w)})`)
          .join(", ");
        lines.push(
          `        vm::Table { fold_case: ${tbl.foldCase}, base: ${tbl.base}, groups: &[${grp}] },`,
        );
      }
      lines.push("    ],");
    } else {
      lines.push("    tables: &[],");
    }
  };

  const internalFnGroups = new Map<string, Set<LangGroup>>();
  for (const enc of encodedLangs) {
    if (enc.baseLang) continue;
    for (const target of enc.embeds) {
      let set = internalFnGroups.get(target);
      if (!set) {
        set = new Set();
        internalFnGroups.set(target, set);
      }
      for (const g of enc.featureGroups) set.add(g);
    }
  }

  for (const enc of encodedLangs) {
    const { spec, tables, hasOwnTables, poolId, featureGroups, baseLang, startMode, embeds, code } = enc;
    const cfg = rustCfgAttr(featureGroups);
    const id = `SPEC_${screamingSnake(spec.name)}`;
    const fnName = rustIdent(spec.name);
    if (baseLang) {
      const baseId = `SPEC_${screamingSnake(baseLang)}`;
      lines.push(
        "",
        cfg,
        `static ${id}: vm::VMSpec = vm::VMSpec {`,
        `    name: ${JSON.stringify(spec.name)},`,
        `    aliases: &[${(spec.aliases ?? []).map((a) => JSON.stringify(a)).join(", ")}],`,
        `    start_mode: ${startMode},`,
        `    pool: ${baseId}.pool,`,
      );
      if (hasOwnTables) {
        emitRustTables(tables);
      } else {
        lines.push(`    tables: ${baseId}.tables,`);
      }
      lines.push(
        `    embeds: ${baseId}.embeds,`,
        `    code: ${baseId}.code,`,
        "};",
      );
    } else {
      lines.push(
        "",
        cfg,
        `static ${id}: vm::VMSpec = vm::VMSpec {`,
        `    name: ${JSON.stringify(spec.name)},`,
        `    aliases: &[${(spec.aliases ?? []).map((a) => JSON.stringify(a)).join(", ")}],`,
        `    start_mode: ${startMode},`,
        `    pool: &POOL_${screamingSnake(poolId)},`,
      );
      emitRustTables(tables);
      lines.push(
        `    embeds: &[${embeds.map((n) => rustIdent(n)).join(", ")}],`,
        ...rustByteLines(code, "    code: ", ","),
        "};",
      );
    }
    if (spec.internal) {
      const callerGroups = internalFnGroups.get(spec.name);
      if (callerGroups && callerGroups.size > 0) {
        lines.push(
          "",
          rustCfgAttr([...callerGroups].sort()),
          `fn ${fnName}() -> &'static Grammar {`,
          "    static GRAM: OnceLock<Grammar> = OnceLock::new();",
          `    GRAM.get_or_init(|| vm::build_vm_grammar(&${id}))`,
          "}",
        );
      }
    } else {
      lines.push(
        "",
        cfg,
        `/// Returns the ${spec.name} grammar.`,
        "#[must_use]",
        `pub fn ${fnName}() -> &'static Grammar {`,
        "    static GRAM: OnceLock<Grammar> = OnceLock::new();",
        `    GRAM.get_or_init(|| vm::build_vm_grammar(&${id}))`,
        "}",
      );
    }
  }

  return lines.join("\n") + "\n";
}

function renderRustGeneratedMod(): string {
  const lines: string[] = [
    HEADER,
    "",
    '#[cfg(feature = "detect")]',
    "pub(crate) mod detect;",
    '#[cfg(feature = "__lang")]',
    "pub(crate) mod grammars;",
    '#[cfg(feature = "__lang")]',
    "pub mod lang;",
    '#[cfg(feature = "themes")]',
    "pub(crate) mod themes;",
  ];
  return lines.join("\n") + "\n";
}

function renderRustRegistry(publicLangs: readonly LangMeta[]): string {
  const featDoc = LANG_GROUPS.map((g) => `\`lang-${g}\``).join(", ");
  const lines: string[] = [
    HEADER,
    "",
    "//! Built-in language grammars for limn.",
    "//!",
    "//! Each language grammar initializes lazily via [`std::sync::OnceLock`] and is",
    `//! gated behind modular Cargo features (${featDoc}).`,
    "",
    "use std::sync::OnceLock;",
    "",
    "use crate::Registry;",
    "",
  ];

  for (const group of LANG_GROUPS) {
    const list = publicLangs
      .filter((l) => l.group === group)
      .map((l) => rustIdent(l.name))
      .sort();
    lines.push(
      `#[cfg(feature = "lang-${group}")]`,
      `pub use super::grammars::{${list.join(", ")}};`,
    );
  }

  lines.push(
    "",
    "static ALL_REG: OnceLock<Registry> = OnceLock::new();",
    "",
    "/// Returns an immutable [`Registry`] containing every enabled built-in language",
    "/// and alias.",
    "#[must_use]",
    "pub fn all() -> &'static Registry {",
    "    ALL_REG.get_or_init(|| {",
    "        #[allow(unused_mut)]",
    `        let mut grammars = Vec::with_capacity(${publicLangs.length});`,
    "",
  );
  for (const group of LANG_GROUPS) {
    const fns = publicLangs
      .filter((l) => l.group === group)
      .map((l) => rustIdent(l.name))
      .sort();
    lines.push(`        #[cfg(feature = "lang-${group}")]`, "        {");
    for (const fn of fns) {
      lines.push(`            grammars.push(${fn}().clone());`);
    }
    lines.push("        }");
  }
  lines.push(
    "",
    "        Registry::new(grammars)",
    "    })",
    "}",
    "",
    "/// Returns sorted canonical names of all enabled built-in languages.",
    "#[must_use]",
    "pub fn names() -> Vec<&'static str> {",
    "    all().names()",
    "}",
  );

  return lines.join("\n") + "\n";
}

function renderRustDetect(detect: DetectData): string {
  const lines: string[] = [
    HEADER,
    "",
    `pub const DETECT_MAX_BYTES: usize = ${detect.maxBytes};`,
    `pub const DETECT_LANG_COUNT: usize = ${detect.langs.length};`,
    `pub const DETECT_FEAT_COUNT: usize = ${detect.feats.length};`,
    "",
    `pub const DETECT_LANG_NAMES: [&str; ${detect.langs.length}] = [${detect.langs.map((n) => JSON.stringify(n)).join(", ")}];`,
    "",
    `pub const DETECT_LANG_BIAS: [i16; ${detect.bias.length}] = [${detect.bias.join(", ")}];`,
    "",
    "pub struct ShebangRule {",
    "    pub needle: &'static str,",
    "    pub lang: &'static str,",
    "}",
    "",
    "pub struct PrefixRule {",
    "    pub prefix: &'static str,",
    "    pub lang: &'static str,",
    "    pub fold: bool,",
    "}",
    "",
    "pub const SHEBANGS: &[ShebangRule] = &[",
    ...detect.shebangs.map(
      (r) =>
        `    ShebangRule { needle: ${JSON.stringify(r.needle)}, lang: ${JSON.stringify(r.lang)} },`,
    ),
    "];",
    "",
    "pub const PREFIXES: &[PrefixRule] = &[",
    ...detect.prefixes.map(
      (r) =>
        `    PrefixRule { prefix: ${JSON.stringify(r.prefix)}, lang: ${JSON.stringify(r.lang)}, fold: ${Boolean(r.fold)} },`,
    ),
    "];",
    "",
    'pub const ENTRIES: &[u8] = b"\\',
  ];
  for (const chunk of encodeEntryChunks(detect.entries, 64)) {
    lines.push(`${chunk}\\`);
  }
  lines.push(
    '";',
    "",
    `pub static FEAT_HASH: [u32; ${detect.feats.length}] = [`,
    ...chunkNums(detect.feats.map((f) => f.hash), 12, "    "),
    "];",
    "",
    `pub static FEAT_OFF: [u16; ${detect.feats.length + 1}] = [`,
    ...chunkNums([...detect.feats.map((f) => f.off), detect.entries.length], 24, "    "),
    "];",
  );
  return lines.join("\n") + "\n";
}

export function generateRust(input: CompileInput): GeneratedFile[] {
  return [
    ["rust/src/generated.rs", renderRustGeneratedMod()],
    ["rust/src/generated/themes.rs", renderRustThemes(input.themes)],
    ["rust/src/generated/grammars.rs", renderRustGrammars(input.bundle)],
    ["rust/src/generated/lang.rs", renderRustRegistry(input.publicLangs)],
    ["rust/src/generated/detect.rs", renderRustDetect(input.detect)],
  ];
}
