import {
  ALL_LANGS,
  CODE_LANGS,
  CUSTOM_WORDS,
  type InterpolationKind,
  type LangGroup,
  langModule,
} from "../langs.ts";
import { MODAL_LANGS } from "../modal.ts";
import { THEMES, TOKEN_KEYS } from "../themes.ts";
import {
  type GeneratedFile,
  HEADER,
  pascalCase,
  runFormatter,
  screamingSnake,
} from "./common.ts";
import { renderRustModal } from "./modal.ts";

const RUST_INTERP_NAMES: Readonly<Record<InterpolationKind, string>> = {
  dollarBrace: "Interpolation::DollarBrace",
  hashBrace: "Interpolation::HashBrace",
  backslashParen: "Interpolation::BackslashParen",
};

function renderRustThemes(): string {
  const lines: string[] = [
    HEADER,
    "",
    "use super::{Color, ColorScheme, Theme};",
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

  return runFormatter(
    ["rustfmt", "--edition", "2024", "--config-path", "rust/rustfmt.toml"],
    lines.join("\n") + "\n",
  );
}

function renderRustLangs(): string {
  const codeCfg =
    '#[cfg(any(feature = "lang-clike", feature = "lang-data", feature = "lang-scripting"))]';
  const lines: string[] = [
    HEADER,
    "",
    codeCfg,
    "use std::sync::OnceLock;",
    "",
    codeCfg,
    "use super::code::{CodeSpec, CustomScanner, build_code_grammar};",
    codeCfg,
    "use crate::Grammar;",
  ];

  for (const cw of CUSTOM_WORDS) {
    lines.push(
      "",
      `#[cfg(feature = "lang-${cw.group}")]`,
      `pub const ${screamingSnake(cw.key)}: &str = ${JSON.stringify(cw.value)};`,
    );
  }

  for (const lang of CODE_LANGS) {
    const typeName = pascalCase(lang.name);
    const cfg = `#[cfg(feature = "lang-${lang.group}")]`;
    const vis = lang.hasCustomHook ? "pub " : "";
    lines.push(
      "",
      cfg,
      `${vis}struct ${typeName};`,
      "",
      cfg,
      `impl CodeSpec for ${typeName} {`,
    );
    lines.push(`    const NAME: &'static str = ${JSON.stringify(lang.name)};`);
    if (lang.aliases?.length) {
      lines.push(
        `    const ALIASES: &'static [&'static str] = &[${lang.aliases.map((a) => JSON.stringify(a)).join(", ")}];`,
      );
    }
    if (lang.keywords)
      lines.push(
        `    const KEYWORDS: &'static str = ${JSON.stringify(lang.keywords)};`,
      );
    if (lang.types)
      lines.push(
        `    const TYPES: &'static str = ${JSON.stringify(lang.types)};`,
      );
    if (lang.constants) {
      lines.push(
        `    const CONSTANTS: &'static str = ${JSON.stringify(lang.constants)};`,
      );
    }
    if (lang.typeAfterKeywords) {
      lines.push(
        `    const TYPE_AFTER_KEYWORDS: &'static str = ${JSON.stringify(lang.typeAfterKeywords)};`,
      );
    }
    if (lang.caseInsensitive)
      lines.push("    const CASE_INSENSITIVE: bool = true;");
    if (lang.lineComments?.length) {
      lines.push(
        `    const LINE_COMMENTS: &'static [&'static str] = &[${lang.lineComments.map((c) => JSON.stringify(c)).join(", ")}];`,
      );
    }
    if (lang.blockComment) {
      lines.push(
        `    const BLOCK_COMMENT: Option<(&'static str, &'static str)> = Some((${JSON.stringify(lang.blockComment[0])}, ${JSON.stringify(lang.blockComment[1])}));`,
      );
    }
    if (lang.nestedBlockComments)
      lines.push("    const NESTED_BLOCK_COMMENTS: bool = true;");
    if (lang.quotes)
      lines.push(
        `    const QUOTES: &'static str = ${JSON.stringify(lang.quotes)};`,
      );
    if (lang.multilineQuotes) {
      lines.push(
        `    const MULTILINE_QUOTES: &'static str = ${JSON.stringify(lang.multilineQuotes)};`,
      );
    }
    if (lang.rawQuotes) {
      lines.push(
        `    const RAW_QUOTES: &'static str = ${JSON.stringify(lang.rawQuotes)};`,
      );
    }
    if (lang.tripleQuotes) lines.push("    const TRIPLE_QUOTES: bool = true;");
    if (lang.stringEscapes)
      lines.push("    const STRING_ESCAPES: bool = true;");
    if (lang.interpolation) {
      lines.push(
        `    const INTERPOLATION: Option<(super::code::Interpolation, &'static str)> = Some((super::code::${RUST_INTERP_NAMES[lang.interpolation.kind]}, ${JSON.stringify(lang.interpolation.quotes)}));`,
      );
    }
    if (lang.typeAfterArrow)
      lines.push("    const TYPE_AFTER_ARROW: bool = true;");
    if (lang.bangMacros) lines.push("    const BANG_MACROS: bool = true;");
    if (lang.identStartExtra) {
      lines.push(
        `    const IDENT_START_EXTRA: &'static str = ${JSON.stringify(lang.identStartExtra)};`,
      );
    }
    if (lang.identContExtra) {
      lines.push(
        `    const IDENT_CONT_EXTRA: &'static str = ${JSON.stringify(lang.identContExtra)};`,
      );
    }
    if (lang.prefixIdent?.prefixes) {
      lines.push(
        `    const PREFIX_IDENT_BYTES: &'static [u8] = b${JSON.stringify(lang.prefixIdent.prefixes)};`,
      );
    }
    if (lang.prefixIdent?.contExtra) {
      lines.push(
        `    const PREFIX_IDENT_CONT: &'static [u8] = b${JSON.stringify(lang.prefixIdent.contExtra)};`,
      );
    }
    lines.push("}");

    if (!lang.hasCustomHook) {
      lines.push("", cfg, `impl CustomScanner for ${typeName} {}`);
    }
    lines.push(
      "",
      cfg,
      `/// Returns the ${lang.name} grammar.`,
      "#[must_use]",
      `pub fn ${lang.name}() -> &'static Grammar {`,
      "    static GRAM: OnceLock<Grammar> = OnceLock::new();",
      `    GRAM.get_or_init(build_code_grammar::<${typeName}>)`,
      "}",
    );
  }

  return runFormatter(
    ["rustfmt", "--edition", "2024", "--config-path", "rust/rustfmt.toml"],
    lines.join("\n") + "\n",
  );
}

function renderRustRegistry(): string {
  const modalGroups = [...new Set(MODAL_LANGS.map((l) => l.group))].sort();

  const lines: string[] = [
    HEADER,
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
    '#[cfg(feature = "lang-clike")]',
    "mod clike;",
    "#[cfg(any(",
    '    feature = "lang-clike",',
    '    feature = "lang-data",',
    '    feature = "lang-scripting"',
    "))]",
    "mod code;",
    '#[cfg(feature = "lang-shell")]',
    "mod formats;",
    '#[cfg(feature = "lang-markup")]',
    "mod html;",
    '#[cfg(feature = "lang-js")]',
    "mod js;",
    '#[cfg(feature = "lang-markup")]',
    "mod markdown;",
    `#[cfg(any(${modalGroups.map((g) => `feature = "lang-${g}"`).join(", ")}))]`,
    "mod modal;",
    `#[cfg(any(${modalGroups.map((g) => `feature = "lang-${g}"`).join(", ")}))]`,
    "mod modal_gen;",
    '#[cfg(feature = "lang-scripting")]',
    "mod python;",
    "#[cfg(any(",
    '    feature = "lang-js",',
    '    feature = "lang-scripting",',
    '    feature = "lang-shell"',
    "))]",
    "mod regex;",
    '#[cfg(feature = "lang-scripting")]',
    "mod scripting;",
    "#[cfg(any(",
    '    feature = "lang-clike",',
    '    feature = "lang-data",',
    '    feature = "lang-js",',
    '    feature = "lang-markup",',
    '    feature = "lang-scripting",',
    '    feature = "lang-shell"',
    "))]",
    "mod shared;",
    '#[cfg(feature = "lang-shell")]',
    "mod shell;",
    "#[cfg(any(",
    '    feature = "lang-clike",',
    '    feature = "lang-data",',
    '    feature = "lang-scripting",',
    '    feature = "lang-shell"',
    "))]",
    "mod specs_gen;",
    '#[cfg(feature = "lang-data")]',
    "mod yaml;",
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
    const byMod = new Map<string, string[]>();
    for (const l of ALL_LANGS) {
      if (l.group !== group) continue;
      const mod = langModule(l.name, "rust");
      const list = byMod.get(mod) ?? [];
      list.push(l.name);
      byMod.set(mod, list);
    }
    for (const [mod, list] of [...byMod.entries()].sort((a, b) =>
      a[0].localeCompare(b[0]),
    )) {
      lines.push(
        `#[cfg(feature = "lang-${group}")]`,
        `pub use ${mod}::{${list.sort().join(", ")}};`,
      );
    }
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

  return runFormatter(
    ["rustfmt", "--edition", "2024", "--config-path", "rust/rustfmt.toml"],
    lines.join("\n") + "\n",
  );
}

export function generateRust(): GeneratedFile[] {
  return [
    ["rust/src/theme/generated.rs", renderRustThemes()],
    ["rust/src/lang/specs_gen.rs", renderRustLangs()],
    ["rust/src/lang/modal_gen.rs", renderRustModal()],
    ["rust/src/lang.rs", renderRustRegistry()],
  ];
}
