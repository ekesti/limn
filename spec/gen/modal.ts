import {
  MODAL_LANGS,
  type ModalLangSpec,
  type ModalRuleDef,
  type TokenKey,
  type TransSpec,
} from "../modal.ts";
import { HEADER, pascalCase, runFormatter } from "./common.ts";
import { GO_TOKEN_NAMES } from "./go.ts";

interface ResolvedModalLang {
  readonly spec: ModalLangSpec;
  readonly modeIdx: ReadonlyMap<string, number>;
}

function checkTrans(
  lang: string,
  modes: ReadonlyMap<string, number>,
  t: TransSpec | undefined,
): void {
  if (!t || !("mode" in t) || t.mode === undefined) return;
  if (!modes.has(t.mode)) {
    throw new Error(`${lang}: unknown mode ${t.mode}`);
  }
  if ("retMode" in t && t.retMode !== undefined && !modes.has(t.retMode)) {
    throw new Error(`${lang}: unknown retMode ${t.retMode}`);
  }
}

function resolveLang(lang: ModalLangSpec): ResolvedModalLang {
  const modeIdx = new Map<string, number>();
  lang.modes.forEach((m, i) => {
    if (modeIdx.has(m.name)) {
      throw new Error(`duplicate mode ${m.name} in ${lang.name}`);
    }
    modeIdx.set(m.name, i);
  });
  for (const m of lang.modes) {
    if (m.rules.length > 32) {
      throw new Error(
        `${lang.name}.${m.name} has ${m.rules.length} rules (max 32)`,
      );
    }
    checkTrans(lang.name, modeIdx, m.newlineTrans);
    checkTrans(lang.name, modeIdx, m.defaultTrans);
    for (const r of m.rules) {
      if ("trans" in r) checkTrans(lang.name, modeIdx, r.trans);
      if ("suffixColonTrans" in r) checkTrans(lang.name, modeIdx, r.suffixColonTrans);
      if ("wordTrans" in r && r.wordTrans) {
        for (const wt of r.wordTrans) checkTrans(lang.name, modeIdx, wt.trans);
      }
      if ("table" in r && r.table !== undefined) {
        if (r.table < 0 || r.table >= lang.tables.length) {
          throw new Error(`${lang.name}: invalid table idx ${r.table}`);
        }
      }
    }
  }
  return { spec: lang, modeIdx };
}

type TargetId = "go" | "rust" | "ts" | "zig";

const RULE_BOOL_KEYS: ReadonlyArray<readonly [tsKey: string, snakeKey: string]> = [
  ["atLineStart", "at_line_start"],
  ["lineStartOrSpace", "line_start_or_space"],
  ["requireSpaceOrEOF", "require_space_or_eof"],
  ["prevBoundary", "prev_boundary"],
  ["caseInsensitive", "case_insensitive"],
  ["emitTodo", "emit_todo"],
  ["nested", "nested"],
  ["multiline", "multiline"],
  ["raw", "raw"],
  ["escapes", "escapes"],
  ["emitEscapes", "emit_escapes"],
  ["doubledQuote", "doubled_quote"],
  ["triple", "triple"],
  ["toEol", "to_eol"],
  ["reqNonEmptyUnclose", "req_non_empty_unclose"],
  ["lookaheadColonProp", "lookahead_colon_prop"],
  ["handleQuotes", "handle_quotes"],
  ["hexColorCheck", "hex_color_check"],
  ["requireDelim", "require_delim"],
  ["requireTableHit", "require_table_hit"],
  ["trimRight", "trim_right"],
  ["suffixColonConsume", "suffix_colon_consume"],
  ["callParenNoSpace", "call_paren_no_space"],
  ["callParenSpaces", "call_paren_spaces"],
  ["repeatPrefix", "repeat_prefix"],
  ["requireSpaceAfter", "require_space_after"],
];

const TOK_PASCAL: Record<TokenKey, string> = {
  plain: "Plain",
  kwd: "Keyword",
  type: "Type",
  const: "Constant",
  num: "Number",
  str: "String",
  esc: "Escape",
  cmnt: "Comment",
  func: "Func",
  var: "Variable",
  prop: "Property",
  oper: "Operator",
  punct: "Punctuation",
  section: "Section",
  ins: "Inserted",
  del: "Deleted",
  err: "Error",
};

const ZIG_TOK_OVERRIDE: Partial<Record<TokenKey, string>> = {
  err: ".err",
  const: ".constant",
  oper: ".operator",
  punct: ".punctuation",
  kwd: ".keyword",
  num: ".number",
  str: ".string",
  esc: ".escape",
  cmnt: ".comment",
  var: ".variable",
  prop: ".property",
  ins: ".inserted",
  del: ".deleted",
};

const RULE_KINDS: Record<ModalRuleDef["kind"], readonly [pascal: string, snake: string]> = {
  lit: ["Lit", "lit"],
  commentEol: ["CommentEol", "comment_eol"],
  commentBlock: ["CommentBlock", "comment_block"],
  quoted: ["Quoted", "quoted"],
  balanced: ["Balanced", "balanced"],
  prefixed: ["Prefixed", "prefixed"],
  word: ["Word", "word"],
  number: ["Number", "number"],
  spanToEol: ["SpanToEol", "span_to_eol"],
};

const ENUM_VALS: Record<string, Record<string, readonly [go: string, pascal: string, snake: string]>> = {
  bodyClass: {
    ident: ["bcIdent", "Ident", "ident"],
    hyphenIdent: ["bcHyphenIdent", "HyphenIdent", "hyphen_ident"],
    cssDotIdent: ["bcCSSDotIdent", "CssDotIdent", "css_dot_ident"],
    asciiAlpha: ["bcASCIIAlpha", "AsciiAlpha", "ascii_alpha"],
    asciiAlnum: ["bcASCIIAlnum", "AsciiAlnum", "ascii_alnum"],
    psVar: ["bcPSVar", "PsVar", "ps_var"],
    psVarIdent: ["bcPSVarIdent", "PsVarIdent", "ps_var_ident"],
    dotIdent: ["bcDotIdent", "DotIdent", "dot_ident"],
    nonSpace: ["bcNonSpace", "NonSpace", "non_space"],
    nextRune: ["bcNextRune", "NextRune", "next_rune"],
    batPercent: ["bcBatPercent", "BatPercent", "bat_percent"],
  },
  wordClass: {
    ident: ["wcIdent", "Ident", "ident"],
    hyphenIdent: ["wcHyphenIdent", "HyphenIdent", "hyphen_ident"],
    cssIdent: ["wcCSSIdent", "CssIdent", "css_ident"],
    bareword: ["wcBareword", "Bareword", "bareword"],
    tomlKey: ["wcTOMLKey", "TomlKey", "toml_key"],
    toEol: ["wcToEol", "ToEol", "to_eol"],
  },
  prevNot: {
    identCont: ["pnIdentCont", "IdentCont", "ident_cont"],
    hyphenIdentCont: ["pnHyphenIdentCont", "HyphenIdentCont", "hyphen_ident_cont"],
  },
  numStyle: {
    standard: ["nsStandard", "Standard", "standard"],
    simpleFloat: ["nsSimpleFloat", "SimpleFloat", "simple_float"],
    tomlNum: ["nsTOMLNum", "TomlNum", "toml_num"],
    tomlSignedNum: ["nsTOMLSignedNum", "TomlSignedNum", "toml_signed_num"],
    jsonNum: ["nsJSONNum", "JsonNum", "json_num"],
    cssNum: ["nsCSSNum", "CssNum", "css_num"],
    asmDollarNum: ["nsAsmDollarNum", "AsmDollarNum", "asm_dollar_num"],
  },
  fallback: {
    emit: ["fbEmit", "Emit", "emit"],
    strictNumber: ["fbStrictNumber", "StrictNumber", "strict_number"],
    strictNumberOrString: ["fbStrictNumberOrString", "StrictNumberOrString", "strict_number_or_string"],
  },
};

const RUST_ENUM_PREFIX: Record<string, string> = {
  bodyClass: "m::BodyClass",
  wordClass: "m::WordClass",
  prevNot: "m::PrevNot",
  numStyle: "m::NumStyle",
  fallback: "m::WordFallback",
};

const TS_ENUM_PREFIX: Record<string, string> = {
  bodyClass: "BodyClass",
  wordClass: "WordClass",
  prevNot: "PrevNot",
  numStyle: "NumStyle",
  fallback: "WordFallback",
};

const TRANS_PASCAL: Record<Exclude<TransSpec["op"], "stay">, readonly [go: string, pascal: string, snake: string]> = {
  set: ["trSet", "Set", "set"],
  push: ["trPush", "Push", "push"],
  pop: ["trPop", "Pop", "pop"],
  reset: ["trReset", "Reset", "reset"],
  resetIfEmpty: ["trResetIfEmpty", "ResetIfEmpty", "reset_if_empty"],
  popReconsume: ["trPopReconsume", "PopReconsume", "pop_reconsume"],
};

function tokName(target: TargetId, k: TokenKey): string {
  switch (target) {
    case "go":
      return k === "plain" ? "limn.Plain" : GO_TOKEN_NAMES[k];
    case "rust":
      return `TokenKind::${TOK_PASCAL[k]}`;
    case "ts":
      return `TokenKind.${TOK_PASCAL[k]}`;
    case "zig":
      return ZIG_TOK_OVERRIDE[k] ?? `.${k}`;
  }
}

function enumName(target: TargetId, group: string, val: string): string {
  const [goVal, pascal, snake] = ENUM_VALS[group]![val]!;
  switch (target) {
    case "go":
      return goVal;
    case "rust":
      return `${RUST_ENUM_PREFIX[group]}::${pascal}`;
    case "ts":
      return `${TS_ENUM_PREFIX[group]}.${pascal}`;
    case "zig":
      return `.${snake}`;
  }
}

function formatTrans(
  target: TargetId,
  t: TransSpec | undefined,
  m: ReadonlyMap<string, number>,
): string {
  if (!t || t.op === "stay") return "";
  const [goOp, pascalOp, snakeOp] = TRANS_PASCAL[t.op];
  const fields: Array<readonly [string, string]> = [];
  if (target === "go") {
    fields.push(["op", goOp]);
  } else if (target === "rust") {
    fields.push(["op", `m::TransOp::${pascalOp}`]);
  } else if (target === "ts") {
    fields.push(["op", `TransOp.${pascalOp}`]);
  } else {
    fields.push([".op", `.${snakeOp}`]);
  }

  if (t.op === "set" || t.op === "reset" || t.op === "resetIfEmpty") {
    fields.push([target === "zig" ? ".mode" : "mode", String(m.get(t.mode)!)]);
    if (target === "rust") fields.push(["ret_mode", "0xff"]);
  } else if (t.op === "push") {
    fields.push([target === "zig" ? ".mode" : "mode", String(m.get(t.mode)!)]);
    const ret = t.retMode ? String(m.get(t.retMode)!) : "0xff";
    if (target === "rust" || target === "zig") {
      fields.push([target === "zig" ? ".ret_mode" : "ret_mode", ret]);
    } else if (target === "go") {
      fields.push(["retMode", ret]);
    } else if (t.retMode) {
      fields.push(["retMode", ret]);
    }
  } else if (t.op === "pop") {
    fields.push([target === "zig" ? ".mode" : "mode", t.mode ? String(m.get(t.mode)!) : "0"]);
    if (target === "rust") fields.push(["ret_mode", "0xff"]);
  } else if (target === "rust") {
    fields.push(["mode", "0"], ["ret_mode", "0xff"]);
  } else if (target === "ts") {
    fields.push(["mode", "0"]);
  }

  const sep = target === "zig" ? " = " : ": ";
  const body = fields.map(([k, v]) => `${k}${sep}${v}`).join(", ");
  if (target === "go") return `modalTrans{${body}}`;
  if (target === "rust") return `m::ModalTrans { ${body} }`;
  if (target === "zig") return `.{ ${body} }`;
  return `{ ${body} }`;
}

function serializeRule(
  target: TargetId,
  r: ModalRuleDef,
  m: ReadonlyMap<string, number>,
): string {
  const snake = target === "rust" || target === "zig";
  const sep = target === "zig" ? " = " : ": ";
  const f: string[] = [];
  const push = (tsKey: string, snakeKey: string, val: string) => {
    const k = snake ? snakeKey : tsKey;
    f.push(target === "zig" ? `.${k}${sep}${val}` : `${k}${sep}${val}`);
  };
  const strSlice = (items: readonly string[]): string => {
    const body = items.map((s) => JSON.stringify(s)).join(", ");
    if (target === "go") return `[]string{${body}}`;
    if (target === "rust") return `&[${body}]`;
    if (target === "zig") return `&.{ ${body} }`;
    return `[${body}]`;
  };

  const [pascalKind, snakeKind] = RULE_KINDS[r.kind];
  const kindExpr =
    target === "go"
      ? `mr${pascalKind}`
      : target === "rust"
        ? `m::RuleKind::${pascalKind}`
        : target === "ts"
          ? `RuleKind.${pascalKind}`
          : `.${snakeKind}`;
  push("kind", "kind", kindExpr);

  if ("lits" in r && r.lits.length) push("lits", "lits", strSlice(r.lits));
  if ("open" in r && r.open) push("open", "open", JSON.stringify(r.open));
  if ("close" in r && r.close) {
    if (r.kind === "balanced") {
      const val =
        target === "go"
          ? JSON.stringify(r.close.charAt(0)).replaceAll('"', "'")
          : String(r.close.charCodeAt(0));
      push("closeByte", "close_byte", val);
    } else {
      push("close", "close", JSON.stringify(r.close));
    }
  }

  for (const [tsKey, snakeKey] of [
    ["delimBytes", "delim_bytes"],
    ["boundaryBytes", "boundary_bytes"],
    ["stopBytes", "stop_bytes"],
  ] as const) {
    const val = (r as Record<string, unknown>)[tsKey] as string | undefined;
    if (val) {
      push(tsKey, snakeKey, target === "rust" ? `b${JSON.stringify(val)}` : JSON.stringify(val));
    }
  }
  if ("units" in r && r.units?.length) push("units", "units", strSlice(r.units));

  for (const [tsKey, snakeKey] of [
    ["emit", "emit"],
    ["fallbackKind", "fallback_kind"],
    ["lookaheadColonKind", "lookahead_colon_kind"],
    ["suffixColonKind", "suffix_colon_kind"],
  ] as const) {
    const val = (r as Record<string, unknown>)[tsKey] as TokenKey | undefined;
    if (val && val !== "plain") push(tsKey, snakeKey, tokName(target, val));
  }

  const ts = "trans" in r ? formatTrans(target, r.trans, m) : "";
  if (ts) push("trans", "trans", ts);
  const scTs = "suffixColonTrans" in r ? formatTrans(target, r.suffixColonTrans, m) : "";
  if (scTs) push("suffixColonTrans", "suffix_colon_trans", scTs);

  if ("wordTrans" in r && r.wordTrans?.length) {
    const stay =
      target === "go"
        ? "modalTrans{}"
        : target === "rust"
          ? "m::ModalTrans::STAY"
          : target === "ts"
            ? "TR_STAY"
            : ".{}";
    const items = r.wordTrans
      .map((wt) => {
        const wtExpr = formatTrans(target, wt.trans, m) || stay;
        if (target === "go") return `{word: ${JSON.stringify(wt.word)}, trans: ${wtExpr}}`;
        if (target === "rust") return `m::WordTrans { word: ${JSON.stringify(wt.word)}, trans: ${wtExpr} }`;
        if (target === "ts") return `{ word: ${JSON.stringify(wt.word)}, trans: ${wtExpr} }`;
        return `.{ .word = ${JSON.stringify(wt.word)}, .trans = ${wtExpr} }`;
      })
      .join(", ");
    if (target === "go") push("wordTrans", "word_trans", `[]wordTrans{${items}}`);
    else if (target === "rust") push("wordTrans", "word_trans", `&[${items}]`);
    else if (target === "ts") push("wordTrans", "word_trans", `[${items}]`);
    else push("wordTrans", "word_trans", `&.{ ${items} }`);
  }

  if (target === "go") {
    push("tableIdx", "table_idx", String("table" in r && r.table !== undefined ? r.table : -1));
  } else if ("table" in r && r.table !== undefined) {
    push("tableIdx", "table_idx", String(r.table));
  }

  if ("wordClass" in r && r.wordClass !== "ident") {
    push("wordClass", "word_class", enumName(target, "wordClass", r.wordClass));
  }
  if ("bodyClass" in r && r.bodyClass !== "ident") {
    push("bodyClass", "body_class", enumName(target, "bodyClass", r.bodyClass));
  }
  if ("prevNot" in r && r.prevNot && r.prevNot !== "none") {
    push("prevNot", "prev_not", enumName(target, "prevNot", r.prevNot));
  }
  if ("style" in r && r.style && r.style !== "standard") {
    push("numStyle", "num_style", enumName(target, "numStyle", r.style));
  }
  if ("fallback" in r && r.fallback && r.fallback !== "none") {
    push("fallback", "fallback", enumName(target, "fallback", r.fallback));
  }

  const qb = r.kind === "quoted" ? r.quote.charCodeAt(0) : r.kind === "prefixed" ? r.prefix.charCodeAt(0) : 0;
  if (qb) push("quoteByte", "quote_byte", String(qb));
  if (r.kind === "prefixed" && r.closeByte) {
    push("closeByte", "close_byte", String(r.closeByte.charCodeAt(0)));
  }

  for (const [tsKey, snakeKey] of RULE_BOOL_KEYS) {
    if ((r as Record<string, unknown>)[tsKey]) push(tsKey, snakeKey, "true");
  }

  if (target === "rust") {
    f.push("..m::ModalRuleSpec::DEFAULT");
    return `m::ModalRuleSpec { ${f.join(", ")} }`;
  }
  if (target === "go") return `{${f.join(", ")}}`;
  if (target === "zig") return `.{ ${f.join(", ")} }`;
  return `{ ${f.join(", ")} }`;
}

export function renderGoModal(goFuncName: (name: string) => string): string {
  const resolved = MODAL_LANGS.map(resolveLang);
  const specGoName = (name: string) => `modalSpec${pascalCase(name)}`;
  const lines: string[] = [
    HEADER,
    "",
    "package lang",
    "",
    'import "github.com/ekesti/limn"',
    "",
    "var (",
    ...resolved.map((r) => `\t${specGoName(r.spec.name)}Gram onceGrammar`),
    ")",
  ];
  for (const { spec, modeIdx } of resolved) {
    const id = specGoName(spec.name);
    const fn = goFuncName(spec.name);
    lines.push("", `var ${id} = modalConfig{`, `\tname: ${JSON.stringify(spec.name)},`);
    if (spec.aliases?.length) {
      lines.push(`\taliases: []string{${spec.aliases.map((a) => JSON.stringify(a)).join(", ")}},`);
    }
    lines.push("\ttables: []wordTableSpec{");
    for (const ts of spec.tables) {
      const gs = ts.groups
        .map(([k, w]) => `{kind: ${tokName("go", k)}, words: ${JSON.stringify(w)}}`)
        .join(", ");
      lines.push(`\t\t{${ts.foldCase ? "foldCase: true, " : ""}groups: []wordGroupSpec{${gs}}},`);
    }
    lines.push("\t},", "\tmodes: []modalModeSpec{");
    for (const m of spec.modes) {
      lines.push("\t\t{");
      if (m.defaultKind && m.defaultKind !== "plain") {
        lines.push(`\t\t\tdefaultKind: ${tokName("go", m.defaultKind)},`);
      }
      if (m.skipSpaces) lines.push("\t\t\tskipSpaces: true,");
      const nlt = formatTrans("go", m.newlineTrans, modeIdx);
      if (nlt) lines.push(`\t\t\tnewlineTrans: ${nlt},`);
      const dt = formatTrans("go", m.defaultTrans, modeIdx);
      if (dt) lines.push(`\t\t\tdefaultTrans: ${dt},`);
      lines.push("\t\t\trules: []modalRuleSpec{");
      for (const r of m.rules) lines.push(`\t\t\t\t${serializeRule("go", r, modeIdx)},`);
      lines.push("\t\t\t},", "\t\t},");
    }
    lines.push(
      "\t},",
      "}",
      "",
      `// ${fn} returns the ${spec.name} grammar.`,
      `func ${fn}() *limn.Grammar {`,
      `\treturn ${id}Gram.get(func() *limn.Grammar {`,
      `\t\treturn buildModalGrammar(${id})`,
      "\t})",
      "}",
    );
  }
  return runFormatter(["gofumpt"], lines.join("\n") + "\n");
}

export function renderRustModal(): string {
  const resolved = MODAL_LANGS.map(resolveLang);
  const lines: string[] = [
    HEADER,
    "",
    "use std::sync::OnceLock;",
    "",
    "use super::modal as m;",
    "use crate::{Grammar, TokenKind};",
  ];
  for (const { spec, modeIdx } of resolved) {
    const cfg = `#[cfg(feature = "lang-${spec.group}")]`;
    const upper = spec.name.toUpperCase();
    lines.push("", cfg, `static SPEC_${upper}: m::ModalSpec = m::ModalSpec {`);
    lines.push(`    name: ${JSON.stringify(spec.name)},`);
    const aliases = spec.aliases?.map((a) => JSON.stringify(a)).join(", ") ?? "";
    lines.push(`    aliases: &[${aliases}],`, "    tables: &[");
    for (const ts of spec.tables) {
      const gs = ts.groups
        .map(([k, w]) => `(${tokName("rust", k)}, ${JSON.stringify(w)})`)
        .join(", ");
      lines.push(`        m::WordTableSpec { fold_case: ${!!ts.foldCase}, groups: &[${gs}] },`);
    }
    lines.push("    ],", "    modes: &[");
    for (const mode of spec.modes) {
      const mf: string[] = [];
      if (mode.defaultKind && mode.defaultKind !== "plain") {
        mf.push(`default_kind: ${tokName("rust", mode.defaultKind)}`);
      }
      if (mode.skipSpaces) mf.push("skip_spaces: true");
      const nlt = formatTrans("rust", mode.newlineTrans, modeIdx);
      if (nlt) mf.push(`newline_trans: ${nlt}`);
      const dt = formatTrans("rust", mode.defaultTrans, modeIdx);
      if (dt) mf.push(`default_trans: ${dt}`);
      lines.push("        m::ModalModeSpec {");
      for (const item of mf) lines.push(`            ${item},`);
      lines.push("            rules: &[");
      for (const r of mode.rules) lines.push(`                ${serializeRule("rust", r, modeIdx)},`);
      lines.push("            ],", "            ..m::ModalModeSpec::DEFAULT", "        },");
    }
    lines.push(
      "    ],",
      "};",
      "",
      cfg,
      `/// Returns the ${spec.name} grammar.`,
      "#[must_use]",
      `pub fn ${spec.name}() -> &'static Grammar {`,
      "    static GRAM: OnceLock<Grammar> = OnceLock::new();",
      `    GRAM.get_or_init(|| m::build_modal_grammar(&SPEC_${upper}))`,
      "}",
    );
  }
  return runFormatter(
    ["rustfmt", "--edition", "2024", "--config-path", "rust/rustfmt.toml"],
    lines.join("\n") + "\n",
  );
}

export function renderTSModal(): string {
  const resolved = MODAL_LANGS.map(resolveLang);
  const lines: string[] = [
    HEADER,
    "",
    'import type { Grammar } from "../engine.js";',
    'import { TokenKind } from "../token.js";',
    "import {",
    "  BodyClass,",
    "  buildModalGrammar,",
    "  NumStyle,",
    "  PrevNot,",
    "  RuleKind,",
    "  TR_STAY,",
    "  TransOp,",
    "  WordClass,",
    "  WordFallback,",
    '} from "./modal.js";',
  ];
  for (const { spec, modeIdx } of resolved) {
    const varName = `spec${pascalCase(spec.name)}`;
    lines.push("", `const ${varName} = {`, `  name: ${JSON.stringify(spec.name)},`);
    if (spec.aliases?.length) lines.push(`  aliases: ${JSON.stringify(spec.aliases)},`);
    lines.push("  tables: [");
    for (const ts of spec.tables) {
      const gs = ts.groups
        .map(([k, w]) => `{ kind: ${tokName("ts", k)}, words: ${JSON.stringify(w)} }`)
        .join(", ");
      lines.push(`    { foldCase: ${!!ts.foldCase}, groups: [${gs}] },`);
    }
    lines.push("  ],", "  modes: [");
    for (const m of spec.modes) {
      lines.push("    {");
      if (m.defaultKind && m.defaultKind !== "plain") {
        lines.push(`      defaultKind: ${tokName("ts", m.defaultKind)},`);
      }
      if (m.skipSpaces) lines.push("      skipSpaces: true,");
      const nlt = formatTrans("ts", m.newlineTrans, modeIdx);
      if (nlt) lines.push(`      newlineTrans: ${nlt},`);
      const dt = formatTrans("ts", m.defaultTrans, modeIdx);
      if (dt) lines.push(`      defaultTrans: ${dt},`);
      lines.push("      rules: [");
      for (const r of m.rules) lines.push(`        ${serializeRule("ts", r, modeIdx)},`);
      lines.push("      ],", "    },");
    }
    lines.push(
      "  ],",
      "};",
      "",
      `/** Returns the ${spec.name} grammar. */`,
      `export const ${spec.name}: () => Grammar = /*@__PURE__*/ buildModalGrammar(${varName});`,
    );
  }
  return lines.join("\n") + "\n";
}

export function renderZigModal(zigIdent: (name: string) => string): string {
  const resolved = MODAL_LANGS.map(resolveLang);
  const lines: string[] = [
    HEADER,
    "",
    'const engine = @import("../engine.zig");',
    'const modal = @import("modal.zig");',
  ];
  for (const { spec, modeIdx } of resolved) {
    lines.push("", `const ${spec.name}_grammar: engine.Grammar = modal.makeModalGrammar(.{`);
    lines.push(`    .name = ${JSON.stringify(spec.name)},`);
    if (spec.aliases?.length) {
      lines.push(`    .aliases = &.{ ${spec.aliases.map((a) => JSON.stringify(a)).join(", ")} },`);
    }
    lines.push("    .tables = &.{");
    for (const ts of spec.tables) {
      const gs = ts.groups
        .map(([k, w]) => `.{ .kind = ${tokName("zig", k)}, .words = ${JSON.stringify(w)} }`)
        .join(", ");
      lines.push(`        .{ ${ts.foldCase ? ".fold_case = true, " : ""}.groups = &.{ ${gs} } },`);
    }
    lines.push("    },", "    .modes = &.{");
    for (const m of spec.modes) {
      lines.push("        .{");
      if (m.defaultKind && m.defaultKind !== "plain") {
        lines.push(`            .default_kind = ${tokName("zig", m.defaultKind)},`);
      }
      if (m.skipSpaces) lines.push("            .skip_spaces = true,");
      const nlt = formatTrans("zig", m.newlineTrans, modeIdx);
      if (nlt) lines.push(`            .newline_trans = ${nlt},`);
      const dt = formatTrans("zig", m.defaultTrans, modeIdx);
      if (dt) lines.push(`            .default_trans = ${dt},`);
      lines.push("            .rules = &.{");
      for (const r of m.rules) lines.push(`                ${serializeRule("zig", r, modeIdx)},`);
      lines.push("            },", "        },");
    }
    lines.push(
      "    },",
      "});",
      "",
      `/// Returns the ${spec.name} grammar.`,
      `pub fn ${zigIdent(spec.name)}() *const engine.Grammar {`,
      `    return &${spec.name}_grammar;`,
      "}",
    );
  }
  return runFormatter(["zig", "fmt", "--stdin"], lines.join("\n") + "\n");
}
