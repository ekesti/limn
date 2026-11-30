import type { LangGroup } from "../dsl/ir.ts";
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
import { ALL_LANGS, VM_LANGS } from "../../grammars/index.ts";
import { THEMES, TOKEN_KEYS } from "../../themes/index.ts";
import { type EncodedLang, escapeByteStr } from "../bytecode/encode.ts";
import {
  type GeneratedFile,
  HEADER,
  runFormatter,
  screamingSnake,
  snakeCase,
} from "./common.ts";

function renderRustThemes(): string {
  const lines: string[] = [
    HEADER,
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

  return runFormatter(
    ["rustfmt", "--edition", "2024", "--config-path", "rust/rustfmt.toml"],
    lines.join("\n") + "\n",
  );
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
    HEADER,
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
    const { spec, strings, masks, embeds, patCode, code } = enc;
    const cfg = spec.rustCfg
      ? `#[cfg(${spec.rustCfg})]`
      : `#[cfg(feature = "lang-${spec.group}")]`;
    const id = `SPEC_${screamingSnake(spec.name)}`;
    const fnName = snakeCase(spec.name);
    lines.push(
      "",
      cfg,
      `static ${id}: vm::VMSpec = vm::VMSpec {`,
      `    name: ${JSON.stringify(spec.name)},`,
      `    aliases: &[${(spec.aliases ?? []).map((a) => JSON.stringify(a)).join(", ")}],`,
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

  return runFormatter(
    ["rustfmt", "--edition", "2024", "--config-path", "rust/rustfmt.toml"],
    lines.join("\n") + "\n",
  );
}

function renderRustGeneratedMod(): string {
  const vmFeatExpr = [...new Set(VM_LANGS.map((l) => l.group))]
    .sort()
    .map((g) => `feature = "lang-${g}"`)
    .join(", ");
  const lines: string[] = [
    HEADER,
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
  return runFormatter(
    ["rustfmt", "--edition", "2024", "--config-path", "rust/rustfmt.toml"],
    lines.join("\n") + "\n",
  );
}

function renderRustRegistry(): string {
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

  return runFormatter(
    ["rustfmt", "--edition", "2024", "--config-path", "rust/rustfmt.toml"],
    lines.join("\n") + "\n",
  );
}

function renderRustDetect(): string {
  const fmtHits = (hits: readonly DetectHit[] | undefined): string =>
    `&[${(hits ?? []).map(([l, p]) => `(${DETECT_LANG_ID[l]}, ${p})`).join(", ")}]`;
  const fmtStrSlice = (arr: readonly string[] | undefined): string =>
    `&[${(arr ?? []).map((s) => JSON.stringify(s)).join(", ")}]`;
  const fmtIdx = (idx: readonly number[]): string => `[${idx.join(", ")}]`;
  const lines: string[] = [
    HEADER,
    "",
    `pub const DETECT_MAX_BYTES: usize = ${DETECT_MAX_BYTES};`,
    `pub const DETECT_MIN_SCORE: i32 = ${DETECT_MIN_SCORE};`,
    `pub const DETECT_LANG_COUNT: usize = ${DETECT_LANGS.length};`,
    "",
    `pub const LP_AT_COL0: u8 = ${DetectLinePrefixFlag.AtCol0};`,
    `pub const LP_NOT_REPEAT: u8 = ${DetectLinePrefixFlag.NotRepeat};`,
    "",
    "pub const LINE_WRAP: u8 = 0;",
    "pub const LINE_KEY_SEP: u8 = 1;",
    "pub const LINE_CONTAINS: u8 = 2;",
    "",
    `pub const LR_TRIM_KEY: u8 = ${DetectLineFlag.TrimKey};`,
    `pub const LR_SPACE_OR_EOL: u8 = ${DetectLineFlag.SpaceOrEol};`,
    "",
    `pub const DETECT_LANG_NAMES: [&str; ${DETECT_LANGS.length}] = [${DETECT_LANGS.map((n) => JSON.stringify(n)).join(", ")}];`,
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
    "    pub contains: &'static str,",
    "    pub any_of: &'static [&'static str],",
    "}",
    "",
    "pub struct WrapRule {",
    "    pub open: u8,",
    "    pub close: u8,",
    "    pub hits: &'static [(usize, i32)],",
    "}",
    "",
    "pub struct LinePrefixRule {",
    "    pub prefix: &'static str,",
    "    pub flags: u8,",
    "    pub hits: &'static [(usize, i32)],",
    "}",
    "",
    "pub struct LineRule {",
    "    pub kind: u8,",
    "    pub flags: u8,",
    "    pub a: &'static [u8],",
    "    pub b: &'static [u8],",
    "    pub forbid: &'static [u8],",
    "    pub hits: &'static [(usize, i32)],",
    "    pub alt_hits: &'static [(usize, i32)],",
    "}",
    "",
    "pub struct WordRule {",
    "    pub word: &'static str,",
    "    pub after: &'static str,",
    "    pub before: &'static str,",
    "    pub hits: &'static [(usize, i32)],",
    "}",
    "",
    "pub struct SymbolRule {",
    "    pub token: &'static str,",
    "    pub advance: usize,",
    "    pub flag: u32,",
    "    pub hits: &'static [(usize, i32)],",
    "}",
    "",
    "pub struct BoostRule {",
    "    pub req_flag: u32,",
    "    pub src: usize,",
    "    pub rival: usize,",
    "    pub dst: usize,",
    "    pub bonus: i32,",
    "    pub win_tie: bool,",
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
        `    PrefixRule { prefix: ${JSON.stringify(r.prefix)}, lang: ${JSON.stringify(r.lang)}, fold: ${Boolean(r.fold)}, contains: ${JSON.stringify(r.contains ?? "")}, any_of: ${fmtStrSlice(r.anyOf)} },`,
    ),
    "];",
    "",
    "pub const WRAPS: &[WrapRule] = &[",
    ...DETECT_WRAPS.map(
      (r) => `    WrapRule { open: ${r.open}, close: ${r.close}, hits: ${fmtHits(r.hits)} },`,
    ),
    "];",
    "",
    `pub const LINE_PREFIX_IDX: [u8; 129] = ${fmtIdx(COMPILED_DETECT.linePrefixes.idx)};`,
    "pub const LINE_PREFIXES: &[LinePrefixRule] = &[",
    ...COMPILED_DETECT.linePrefixes.items.map((r) => {
      const flags =
        (r.atCol0 ? DetectLinePrefixFlag.AtCol0 : 0) |
        (r.notRepeat ? DetectLinePrefixFlag.NotRepeat : 0);
      return `    LinePrefixRule { prefix: ${JSON.stringify(r.prefix)}, flags: ${flags}, hits: ${fmtHits(r.hits)} },`;
    }),
    "];",
    "",
    "pub const LINE_RULES: &[LineRule] = &[",
    ...DETECT_LINE_RULES.map((r) => {
      const flags =
        (r.trimKey ? DetectLineFlag.TrimKey : 0) |
        (r.spaceOrEol ? DetectLineFlag.SpaceOrEol : 0);
      return `    LineRule { kind: ${r.kind}, flags: ${flags}, a: b${JSON.stringify(r.a)}, b: b${JSON.stringify(r.b ?? "")}, forbid: b${JSON.stringify(r.forbid ?? "")}, hits: ${fmtHits(r.hits)}, alt_hits: ${fmtHits(r.altHits)} },`;
    }),
    "];",
    "",
    `pub const WORD_IDX: [u8; 129] = ${fmtIdx(COMPILED_DETECT.words.idx)};`,
    "pub const WORDS: &[WordRule] = &[",
    ...COMPILED_DETECT.words.items.map(
      (r) =>
        `    WordRule { word: ${JSON.stringify(r.word)}, after: ${JSON.stringify(r.after ?? "")}, before: ${JSON.stringify(r.before ?? "")}, hits: ${fmtHits(r.hits)} },`,
    ),
    "];",
    "",
    `pub const SYMBOL_IDX: [u8; 129] = ${fmtIdx(COMPILED_DETECT.symbols.idx)};`,
    "pub const SYMBOLS: &[SymbolRule] = &[",
    ...COMPILED_DETECT.symbols.items.map(
      (r) =>
        `    SymbolRule { token: ${JSON.stringify(r.token)}, advance: ${r.advance ?? 1}, flag: ${r.flag ?? 0}, hits: ${fmtHits(r.hits)} },`,
    ),
    "];",
    "",
    "pub const BOOSTS: &[BoostRule] = &[",
    ...DETECT_BOOSTS.map(
      (r) =>
        `    BoostRule { req_flag: ${r.reqFlag}, src: ${DETECT_LANG_ID[r.src]}, rival: ${DETECT_LANG_ID[r.rival]}, dst: ${DETECT_LANG_ID[r.dst]}, bonus: ${r.bonus}, win_tie: ${Boolean(r.winTie)} },`,
    ),
    "];",
  ];
  return runFormatter(
    ["rustfmt", "--edition", "2024", "--config-path", "rust/rustfmt.toml"],
    lines.join("\n") + "\n",
  );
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
