import type { LangGroup } from "../dsl/ir.ts";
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
import { ALL_LANGS, VM_LANGS } from "../../../grammars/index.ts";
import { THEMES, TOKEN_KEYS } from "../../../themes/index.ts";
import { type EncodedLang, escapeByteStr } from "../bytecode/encode.ts";
import {
  encodeEntryChunks,
  type GeneratedFile,
  HEADER,
  screamingSnake,
  snakeCase,
} from "./common.ts";

const RUST_HEADER = [HEADER];

function renderRustThemes(): string {
  const lines: string[] = [
    ...RUST_HEADER,
    "",
    "use crate::theme::{Color, ColorScheme, Theme};",
  ];

  for (const th of THEMES) {
    const id = screamingSnake(th.name);
    const schemeVariant =
      th.scheme === "dark" ? "ColorScheme::Dark" : "ColorScheme::Light";
    lines.push(
      "",
      `/// ${th.doc}`,
      `pub const ${id}: Theme = Theme {`,
      `    name: ${JSON.stringify(th.name)},`,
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
    lines.push("    ],", "};");
  }

  const sortedNames = THEMES.map((t) => t.name).sort();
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
  for (const th of THEMES) {
    lines.push(
      `        ${JSON.stringify(th.name)} => Some(&${screamingSnake(th.name)}),`,
    );
  }
  lines.push("        _ => None,", "    }", "}");

  return lines.join("\n") + "\n";
}

function chunkNums(
  nums: readonly number[],
  perLine: number,
  indent: string,
): string[] {
  const out: string[] = [];
  for (let i = 0; i < nums.length; i += perLine) {
    out.push(indent + nums.slice(i, i + perLine).join(", ") + ",");
  }
  return out;
}

function renderRustGrammars(encodedLangs: readonly EncodedLang[]): string {
  const anyVMFeat = [...new Set(VM_LANGS.map((l) => l.group))]
    .sort()
    .map((g) => `feature = "lang-${g}"`)
    .join(", ");
  const lines: string[] = [
    ...RUST_HEADER,
    "",
    `#[cfg(any(${anyVMFeat}))]`,
    "use std::sync::OnceLock;",
    "",
    `#[cfg(any(${anyVMFeat}))]`,
    "use crate::Grammar;",
    `#[cfg(any(${anyVMFeat}))]`,
    "use crate::vm;",
  ];

  for (const enc of encodedLangs) {
    const { spec, baseLang, startMode, strings, masks, embeds, patCode, code } = enc;
    const cfg = spec.rustCfg
      ? `#[cfg(${spec.rustCfg})]`
      : `#[cfg(feature = "lang-${spec.group}")]`;
    const id = `SPEC_${screamingSnake(spec.name)}`;
    const fnName = snakeCase(spec.name);
    if (baseLang) {
      const baseId = `SPEC_${screamingSnake(baseLang)}`;
      lines.push(
        "",
        cfg,
        `static ${id}: vm::VMSpec = vm::VMSpec {`,
        `    name: ${JSON.stringify(spec.name)},`,
        `    aliases: &[${(spec.aliases ?? []).map((a) => JSON.stringify(a)).join(", ")}],`,
        `    start_mode: ${startMode},`,
        `    tables: ${baseId}.tables,`,
        `    strings: ${baseId}.strings,`,
        `    masks: ${baseId}.masks,`,
        `    embeds: ${baseId}.embeds,`,
        `    pat_code: ${baseId}.pat_code,`,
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
      );
      if (spec.tables.length) {
        lines.push("    tables: &[");
        for (const tbl of spec.tables) {
          const grp = tbl.groups
            .map(([k, w]) => `(${TOKEN_KIND_ID[k]}, ${JSON.stringify(w)})`)
            .join(", ");
          lines.push(
            `        vm::Table { fold_case: ${!!tbl.foldCase}, groups: &[${grp}] },`,
          );
        }
        lines.push("    ],");
      } else {
        lines.push("    tables: &[],");
      }
      lines.push(
        `    strings: &[${strings.map((s) => escapeByteStr(s)).join(", ")}],`,
        `    masks: &[${masks.map((m) => `b${escapeByteStr(m)}`).join(", ")}],`,
        `    embeds: &[${embeds.map((n) => snakeCase(n)).join(", ")}],`,
        "    pat_code: &[",
        ...chunkNums(patCode, 24, "        "),
        "    ],",
        "    code: &[",
        ...chunkNums(code, 24, "        "),
        "    ],",
        "};",
      );
    }
    lines.push(
      "",
      cfg,
      ...(spec.internal
        ? [
            `fn ${fnName}() -> &'static Grammar {`,
            "    static GRAM: OnceLock<Grammar> = OnceLock::new();",
            `    GRAM.get_or_init(|| vm::build_vm_grammar(&${id}))`,
            "}",
          ]
        : [
            `/// Returns the ${spec.name} grammar.`,
            "#[must_use]",
            `pub fn ${fnName}() -> &'static Grammar {`,
            "    static GRAM: OnceLock<Grammar> = OnceLock::new();",
            `    GRAM.get_or_init(|| vm::build_vm_grammar(&${id}))`,
            "}",
          ]),
    );
  }

  return lines.join("\n") + "\n";
}

function renderRustGeneratedMod(): string {
  const vmFeatExpr = [...new Set(VM_LANGS.map((l) => l.group))]
    .sort()
    .map((g) => `feature = "lang-${g}"`)
    .join(", ");
  const lines: string[] = [
    ...RUST_HEADER,
    "",
    '#[cfg(feature = "detect")]',
    "pub(crate) mod detect;",
    `#[cfg(any(${vmFeatExpr}))]`,
    "pub(crate) mod grammars;",
    `#[cfg(any(${vmFeatExpr}))]`,
    "pub mod lang;",
    '#[cfg(feature = "themes")]',
    "pub(crate) mod themes;",
  ];
  return lines.join("\n") + "\n";
}

function renderRustRegistry(): string {
  const lines: string[] = [
    ...RUST_HEADER,
    "",
    "//! Built-in language grammars for limn.",
    "//!",
    "//! Each language grammar initializes lazily via [`std::sync::OnceLock`] and is",
    "//! gated behind modular Cargo features (`lang-clike`, `lang-js`,",
    "//! `lang-scripting`, `lang-data`, `lang-markup`, `lang-shell`).",
    "",
    "use std::sync::OnceLock;",
    "",
    "use crate::Registry;",
    "",
  ];

  const groups: readonly LangGroup[] = [
    "clike",
    "data",
    "js",
    "markup",
    "scripting",
    "shell",
  ];
  for (const group of groups) {
    const list = ALL_LANGS.filter((l) => l.group === group)
      .map((l) => snakeCase(l.name))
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
    `        let mut grammars = Vec::with_capacity(${ALL_LANGS.length});`,
    "",
  );
  for (const group of groups) {
    const fns = ALL_LANGS.filter((l) => l.group === group)
      .map((l) => l.name)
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

function renderRustDetect(): string {
  const lines: string[] = [
    ...RUST_HEADER,
    "",
    `pub const DETECT_MAX_BYTES: usize = ${DETECT_MAX_BYTES};`,
    `pub const DETECT_LANG_COUNT: usize = ${DETECT_LANGS.length};`,
    `pub const DETECT_FEAT_COUNT: usize = ${DETECT_FEATS.length};`,
    "",
    `pub const DETECT_LANG_NAMES: [&str; ${DETECT_LANGS.length}] = [${DETECT_LANGS.map((n) => JSON.stringify(n)).join(", ")}];`,
    "",
    `pub const DETECT_LANG_BIAS: [i16; ${DETECT_BIAS.length}] = [${DETECT_BIAS.join(", ")}];`,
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
    ...DETECT_SHEBANGS.map(
      (r) =>
        `    ShebangRule { needle: ${JSON.stringify(r.needle)}, lang: ${JSON.stringify(r.lang)} },`,
    ),
    "];",
    "",
    "pub const PREFIXES: &[PrefixRule] = &[",
    ...DETECT_PREFIXES.map(
      (r) =>
        `    PrefixRule { prefix: ${JSON.stringify(r.prefix)}, lang: ${JSON.stringify(r.lang)}, fold: ${Boolean(r.fold)} },`,
    ),
    "];",
    "",
    'pub const ENTRIES: &[u8] = b"\\',
  ];
  for (const chunk of encodeEntryChunks(DETECT_ENTRIES, 64)) {
    lines.push(`${chunk}\\`);
  }
  lines.push(
    '";',
    "",
    `pub const FEAT_HASH: [u32; ${DETECT_FEATS.length}] = [`,
    ...chunkNums(DETECT_FEATS.map((f) => f.hash), 12, "    "),
    "];",
    "",
    `pub const FEAT_OFF: [u16; ${DETECT_FEATS.length}] = [`,
    ...chunkNums(DETECT_FEATS.map((f) => f.off), 24, "    "),
    "];",
    "",
    `pub const FEAT_CNT: [u8; ${DETECT_FEATS.length}] = [`,
    ...chunkNums(DETECT_FEATS.map((f) => f.cnt), 32, "    "),
    "];",
  );
  return lines.join("\n") + "\n";
}

export function generateRust(encodedLangs: readonly EncodedLang[]): GeneratedFile[] {
  return [
    ["rust/src/generated.rs", renderRustGeneratedMod()],
    ["rust/src/generated/themes.rs", renderRustThemes()],
    ["rust/src/generated/grammars.rs", renderRustGrammars(encodedLangs)],
    ["rust/src/generated/lang.rs", renderRustRegistry()],
    ["rust/src/generated/detect.rs", renderRustDetect()],
  ];
}
