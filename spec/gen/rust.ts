import { type CodeLangSpec, type InterpolationKind } from "../langs.ts";
import { TOKEN_KEYS, type ThemeSpec } from "../themes.ts";
import { type GeneratedFile, HEADER, pascalCase, runFormatter, screamingSnake } from "./common.ts";

const RUST_INTERP_NAMES: Readonly<Record<InterpolationKind, string>> = {
  dollarBrace: "Interpolation::DollarBrace",
  hashBrace: "Interpolation::HashBrace",
  backslashParen: "Interpolation::BackslashParen",
};

function renderRustThemes(themes: readonly ThemeSpec[]): string {
  const lines: string[] = [HEADER, "", "use super::{Color, ColorScheme, Theme};"];

  for (const th of themes) {
    const id = screamingSnake(th.name);
    const schemeVariant = th.scheme === "dark" ? "ColorScheme::Dark" : "ColorScheme::Light";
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

  const sortedNames = themes.map((t) => t.name).sort();
  lines.push("", "/// Sorted list of all built-in theme names.", "pub const NAMES: &[&str] = &[");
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
    lines.push(`        ${JSON.stringify(th.name)} => Some(&${screamingSnake(th.name)}),`);
  }
  lines.push("        _ => None,", "    }", "}");

  return runFormatter(
    ["rustfmt", "--edition", "2024", "--config-path", "rust/rustfmt.toml"],
    lines.join("\n") + "\n",
  );
}

function renderRustLangs(langs: readonly CodeLangSpec[]): string {
  const lines: string[] = [HEADER, "", "use super::code::CodeSpec;"];

  for (const lang of langs) {
    const typeName = pascalCase(lang.name);
    const cfg = `#[cfg(feature = "lang-${lang.group}")]`;
    lines.push("", cfg, `pub(super) struct ${typeName};`, "", cfg, `impl CodeSpec for ${typeName} {`);
    lines.push(`    const NAME: &'static str = ${JSON.stringify(lang.name)};`);
    if (lang.aliases?.length) {
      lines.push(
        `    const ALIASES: &'static [&'static str] = &[${lang.aliases.map((a) => JSON.stringify(a)).join(", ")}];`,
      );
    }
    if (lang.keywords) lines.push(`    const KEYWORDS: &'static str = ${JSON.stringify(lang.keywords)};`);
    if (lang.types) lines.push(`    const TYPES: &'static str = ${JSON.stringify(lang.types)};`);
    if (lang.constants) {
      lines.push(`    const CONSTANTS: &'static str = ${JSON.stringify(lang.constants)};`);
    }
    if (lang.typeAfterKeywords) {
      lines.push(
        `    const TYPE_AFTER_KEYWORDS: &'static str = ${JSON.stringify(lang.typeAfterKeywords)};`,
      );
    }
    if (lang.caseInsensitive) lines.push("    const CASE_INSENSITIVE: bool = true;");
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
    if (lang.nestedBlockComments) lines.push("    const NESTED_BLOCK_COMMENTS: bool = true;");
    if (lang.quotes) lines.push(`    const QUOTES: &'static str = ${JSON.stringify(lang.quotes)};`);
    if (lang.multilineQuotes) {
      lines.push(`    const MULTILINE_QUOTES: &'static str = ${JSON.stringify(lang.multilineQuotes)};`);
    }
    if (lang.rawQuotes) {
      lines.push(`    const RAW_QUOTES: &'static str = ${JSON.stringify(lang.rawQuotes)};`);
    }
    if (lang.tripleQuotes) lines.push("    const TRIPLE_QUOTES: bool = true;");
    if (lang.stringEscapes) lines.push("    const STRING_ESCAPES: bool = true;");
    if (lang.interpolation) {
      lines.push(
        `    const INTERPOLATION: Option<(super::code::Interpolation, &'static str)> = Some((super::code::${RUST_INTERP_NAMES[lang.interpolation.kind]}, ${JSON.stringify(lang.interpolation.quotes)}));`,
      );
    }
    if (lang.typeAfterArrow) lines.push("    const TYPE_AFTER_ARROW: bool = true;");
    if (lang.bangMacros) lines.push("    const BANG_MACROS: bool = true;");
    if (lang.identStartExtra) {
      lines.push(
        `    const IDENT_START_EXTRA: &'static str = ${JSON.stringify(lang.identStartExtra)};`,
      );
    }
    if (lang.identContExtra) {
      lines.push(`    const IDENT_CONT_EXTRA: &'static str = ${JSON.stringify(lang.identContExtra)};`);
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
  }

  return runFormatter(
    ["rustfmt", "--edition", "2024", "--config-path", "rust/rustfmt.toml"],
    lines.join("\n") + "\n",
  );
}

export function generateRust(
  themes: readonly ThemeSpec[],
  langs: readonly CodeLangSpec[],
): GeneratedFile[] {
  return [
    ["rust/src/theme/generated.rs", renderRustThemes(themes)],
    ["rust/src/lang/specs_gen.rs", renderRustLangs(langs)],
  ];
}
