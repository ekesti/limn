import {
  type BodyClass,
  MODAL_LANGS,
  type ModalLangSpec,
  type ModalRuleDef,
  type TokenKey,
  type TransSpec,
  type WordClass,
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

const FLAG_DEFS = [
  ["atLineStart", "AtLineStart", "AT_LINE_START", "f_at_line_start"],
  ["lineStartOrSpace", "LineStartOrSpace", "LINE_START_OR_SPACE", "f_line_start_or_space"],
  ["requireSpaceOrEOF", "RequireSpaceOrEOF", "REQUIRE_SPACE_OR_EOF", "f_require_space_or_eof"],
  ["caseInsensitive", "CaseInsensitive", "CASE_INSENSITIVE", "f_case_insensitive"],
  ["emitTodo", "EmitTodo", "EMIT_TODO", "f_emit_todo"],
  ["nested", "Nested", "NESTED", "f_nested"],
  ["multiline", "Multiline", "MULTILINE", "f_multiline"],
  ["raw", "Raw", "RAW", "f_raw"],
  ["escapes", "Escapes", "ESCAPES", "f_escapes"],
  ["doubledQuote", "DoubledQuote", "DOUBLED_QUOTE", "f_doubled_quote"],
  ["triple", "Triple", "TRIPLE", "f_triple"],
  ["toEol", "ToEol", "TO_EOL", "f_to_eol"],
  ["reqNonEmptyUnclose", "ReqNonEmptyUnclose", "REQ_NONEMPTY_UNCLOSE", "f_req_nonempty_unclose"],
  ["lookaheadColonProp", "LookaheadColonProp", "LOOKAHEAD_COLON_PROP", "f_lookahead_colon_prop"],
  ["hexColorCheck", "HexColorCheck", "HEX_COLOR_CHECK", "f_hex_color_check"],
  ["requireDelim", "RequireDelim", "REQUIRE_DELIM", "f_require_delim"],
  ["requireTableHit", "RequireTableHit", "REQUIRE_TABLE_HIT", "f_require_table_hit"],
  ["trimRight", "TrimRight", "TRIM_RIGHT", "f_trim_right"],
  ["callParenNoSpace", "CallParenNoSpace", "CALL_PAREN_NO_SPACE", "f_call_paren_no_space"],
  ["callParenSpaces", "CallParenSpaces", "CALL_PAREN_SPACES", "f_call_paren_spaces"],
  ["repeatPrefix", "RepeatPrefix", "REPEAT_PREFIX", "f_repeat_prefix"],
  ["requireSpaceAfter", "RequireSpaceAfter", "REQUIRE_SPACE_AFTER", "f_require_space_after"],
  ["nextRune", "NextRune", "NEXT_RUNE", "f_next_rune"],
  ["batPercent", "BatPercent", "BAT_PERCENT", "f_bat_percent"],
  ["bareword", "Bareword", "BAREWORD", "f_bareword"],
  ["signed", "Signed", "SIGNED", "f_signed"],
  ["strictNum", "StrictNum", "STRICT_NUM", "f_strict_num"],
] as const;

type FlagKey = (typeof FLAG_DEFS)[number][0];

const FLAG_BY_KEY = new Map(FLAG_DEFS.map((d) => [d[0], d] as const));

function formatFlagName(target: TargetId, key: FlagKey): string {
  const [, pascal, scream, snake] = FLAG_BY_KEY.get(key)!;
  switch (target) {
    case "go":
      return `rf${pascal}`;
    case "rust":
      return `m::F_${scream}`;
    case "ts":
      return `RF.${pascal}`;
    case "zig":
      return `modal.${snake}`;
  }
}

type CCSym =
  | "alpha"
  | "digit"
  | "under"
  | "hyphen"
  | "dot"
  | "colon"
  | "nonSpace"
  | "identStart"
  | "identCont";

const CC_NAMES: Record<CCSym, readonly [go: string, rust: string, ts: string, zig: string]> = {
  alpha: ["mcAlpha", "m::CC_ALPHA", "CC.Alpha", "modal.cc_alpha"],
  digit: ["mcDigit", "m::CC_DIGIT", "CC.Digit", "modal.cc_digit"],
  under: ["mcUnder", "m::CC_UNDER", "CC.Under", "modal.cc_under"],
  hyphen: ["mcHyphen", "m::CC_HYPHEN", "CC.Hyphen", "modal.cc_hyphen"],
  dot: ["mcDot", "m::CC_DOT", "CC.Dot", "modal.cc_dot"],
  colon: ["mcColon", "m::CC_COLON", "CC.Colon", "modal.cc_colon"],
  nonSpace: ["mcNonSpace", "m::CC_NONSPACE", "CC.NonSpace", "modal.cc_nonspace"],
  identStart: ["mcIdentStart", "m::CC_IDENT_START", "CC.IdentStart", "modal.cc_ident_start"],
  identCont: ["mcIdentCont", "m::CC_IDENT_CONT", "CC.IdentCont", "modal.cc_ident_cont"],
};

function formatCC(target: TargetId, syms: readonly CCSym[]): string {
  if (syms.length === 0) return "";
  const idx = target === "go" ? 0 : target === "rust" ? 1 : target === "ts" ? 2 : 3;
  return syms.map((s) => CC_NAMES[s][idx]).join(" | ");
}

function bodyClassToMasks(bc: BodyClass): { start: CCSym[]; cont: CCSym[]; flag?: FlagKey } {
  switch (bc) {
    case "ident":
      return { start: ["identStart"], cont: ["identCont"] };
    case "hyphenIdent":
      return { start: ["identStart"], cont: ["identCont", "hyphen"] };
    case "cssDotIdent":
      return { start: ["identStart", "hyphen"], cont: ["identCont", "hyphen"] };
    case "asciiAlpha":
      return { start: ["alpha"], cont: ["alpha"] };
    case "asciiAlnum":
      return { start: ["alpha", "digit"], cont: ["alpha", "digit"] };
    case "psVar":
      return {
        start: ["alpha", "digit", "under", "colon"],
        cont: ["alpha", "digit", "under", "colon"],
      };
    case "psVarIdent":
      return { start: ["identStart"], cont: ["alpha", "digit", "under", "colon"] };
    case "dotIdent":
      return { start: ["identStart"], cont: ["identCont", "dot"] };
    case "nonSpace":
      return { start: ["nonSpace"], cont: ["nonSpace"] };
    case "nextRune":
      return { start: [], cont: [], flag: "nextRune" };
    case "batPercent":
      return { start: [], cont: [], flag: "batPercent" };
  }
}

function wordClassToMasks(wc: WordClass): { start: CCSym[]; cont: CCSym[]; flag?: FlagKey } {
  switch (wc) {
    case "ident":
      return { start: ["identStart"], cont: ["identCont"] };
    case "hyphenIdent":
    case "cssIdent":
      return {
        start: wc === "cssIdent" ? ["identStart", "hyphen"] : ["identStart"],
        cont: ["identCont", "hyphen"],
      };
    case "tomlKey":
      return { start: ["identStart", "digit"], cont: ["identCont", "hyphen"] };
    case "bareword":
      return { start: [], cont: [], flag: "bareword" };
    case "toEol":
      return { start: [], cont: [], flag: "toEol" };
  }
}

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

const NUM_STYLES: Record<string, readonly [go: string, pascal: string, snake: string]> = {
  standard: ["nsStandard", "Standard", "standard"],
  simpleFloat: ["nsSimpleFloat", "SimpleFloat", "simple_float"],
  tomlNum: ["nsTOMLNum", "TomlNum", "toml_num"],
  tomlSignedNum: ["nsTOMLNum", "TomlNum", "toml_num"],
  jsonNum: ["nsJSONNum", "JsonNum", "json_num"],
  cssNum: ["nsCSSNum", "CssNum", "css_num"],
  asmDollarNum: ["nsAsmDollarNum", "AsmDollarNum", "asm_dollar_num"],
};

function tokName(target: TargetId, k: TokenKey): string {
  switch (target) {
    case "go":
      return k === "plain" ? "limn.Plain" : GO_TOKEN_NAMES[k];
    case "rust":
      return `T::${TOK_PASCAL[k]}`;
    case "ts":
      return `TokenKind.${TOK_PASCAL[k]}`;
    case "zig":
      return ZIG_TOK_OVERRIDE[k] ?? `.${k}`;
  }
}

function numStyleName(target: TargetId, rawStyle: string): string {
  const [goVal, pascal, snake] = NUM_STYLES[rawStyle]!;
  if (target === "go") return goVal;
  if (target === "rust") return `m::NS::${pascal}`;
  if (target === "ts") return `NumStyle.${pascal}`;
  return `.${snake}`;
}

function formatTrans(
  target: TargetId,
  t: TransSpec | undefined,
  m: ReadonlyMap<string, number>,
): string {
  if (!t || t.op === "stay") return "";
  if (target === "rust") {
    switch (t.op) {
      case "set":
        return `m::set(${m.get(t.mode)!})`;
      case "push":
        return t.retMode
          ? `m::push_ret(${m.get(t.mode)!}, ${m.get(t.retMode)!})`
          : `m::push(${m.get(t.mode)!})`;
      case "pop":
        return `m::pop(${t.mode ? m.get(t.mode)! : 0})`;
      case "reset":
        return `m::reset(${m.get(t.mode)!})`;
      case "resetIfEmpty":
        return `m::reset_empty(${m.get(t.mode)!})`;
      case "popReconsume":
        return "m::POP_RE";
    }
  }
  if (target === "go") {
    switch (t.op) {
      case "set":
        return `trSetMode(${m.get(t.mode)!})`;
      case "push":
        return t.retMode
          ? `trPushRet(${m.get(t.mode)!}, ${m.get(t.retMode)!})`
          : `trPushMode(${m.get(t.mode)!})`;
      case "pop":
        return `trPopMode(${t.mode ? m.get(t.mode)! : 0})`;
      case "reset":
        return `trResetMode(${m.get(t.mode)!})`;
      case "resetIfEmpty":
        return `trResetEmpty(${m.get(t.mode)!})`;
      case "popReconsume":
        return "trPopRe";
    }
  }
  if (target === "zig") {
    switch (t.op) {
      case "set":
        return `modal.trSet(${m.get(t.mode)!})`;
      case "push":
        return `modal.trPush(${m.get(t.mode)!}, ${t.retMode ? m.get(t.retMode)! : "0xff"})`;
      case "pop":
        return `modal.trPop(${t.mode ? m.get(t.mode)! : 0})`;
      case "reset":
        return `modal.trReset(${m.get(t.mode)!})`;
      case "resetIfEmpty":
        return `modal.trResetEmpty(${m.get(t.mode)!})`;
      case "popReconsume":
        return "modal.tr_pop_re";
    }
  }
  // TS uses pure object literals so /*@__PURE__*/ top-level constants tree-shake cleanly.
  switch (t.op) {
    case "set":
      return `{ op: TransOp.Set, mode: ${m.get(t.mode)!} }`;
    case "push":
      return t.retMode
        ? `{ op: TransOp.Push, mode: ${m.get(t.mode)!}, retMode: ${m.get(t.retMode)!} }`
        : `{ op: TransOp.Push, mode: ${m.get(t.mode)!} }`;
    case "pop":
      return `{ op: TransOp.Pop, mode: ${t.mode ? m.get(t.mode)! : 0} }`;
    case "reset":
      return `{ op: TransOp.Reset, mode: ${m.get(t.mode)!} }`;
    case "resetIfEmpty":
      return `{ op: TransOp.ResetIfEmpty, mode: ${m.get(t.mode)!} }`;
    case "popReconsume":
      return "{ op: TransOp.PopReconsume, mode: 0 }";
  }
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
        ? `m::K::${pascalKind}`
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

  const fallbackKind: TokenKey | undefined =
    "fallback" in r && r.fallback === "strictNumberOrString"
      ? "str"
      : "fallbackKind" in r
        ? r.fallbackKind
        : undefined;

  for (const [tsKey, snakeKey, val] of [
    ["emit", "emit", "emit" in r ? r.emit : undefined],
    ["fallbackKind", "fallback_kind", fallbackKind],
    ["lookaheadColonKind", "lookahead_colon_kind", "lookaheadColonKind" in r ? r.lookaheadColonKind : undefined],
    ["suffixColonKind", "suffix_colon_kind", "suffixColonKind" in r ? r.suffixColonKind : undefined],
  ] as const) {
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
          ? "m::STAY"
          : target === "ts"
            ? "TR_STAY"
            : ".{}";
    const items = r.wordTrans
      .map((wt) => {
        const wtExpr = formatTrans(target, wt.trans, m) || stay;
        if (target === "go") return `{word: ${JSON.stringify(wt.word)}, trans: ${wtExpr}}`;
        if (target === "rust") return `m::WT { word: ${JSON.stringify(wt.word)}, trans: ${wtExpr} }`;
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

  const flags: FlagKey[] = [];
  let startSyms: CCSym[] = [];
  let contSyms: CCSym[] = [];
  if (r.kind === "prefixed") {
    const cc = bodyClassToMasks(r.bodyClass);
    startSyms = cc.start;
    contSyms = cc.cont;
    if (cc.flag) flags.push(cc.flag);
  } else if (r.kind === "word") {
    const cc = wordClassToMasks(r.wordClass);
    startSyms = cc.start;
    contSyms = cc.cont;
    if (cc.flag) flags.push(cc.flag);
  }
  const startExpr = formatCC(target, startSyms);
  const contExpr = formatCC(target, contSyms);
  if (startExpr) push("startCC", "start_cc", startExpr);
  if (contExpr) push("contCC", "cont_cc", contExpr);

  if ("prevNot" in r && r.prevNot && r.prevNot !== "none") {
    const prevExpr = formatCC(
      target,
      r.prevNot === "hyphenIdentCont" ? ["identCont", "hyphen"] : ["identCont"],
    );
    push("prevNot", "prev_not", prevExpr);
  }

  if ("style" in r && r.style && r.style !== "standard") {
    push("numStyle", "num_style", numStyleName(target, r.style));
    if (r.style === "tomlSignedNum") flags.push("signed");
  }

  if ("fallback" in r && (r.fallback === "strictNumber" || r.fallback === "strictNumberOrString")) {
    flags.push("strictNum");
  }

  const qb = r.kind === "quoted" ? r.quote.charCodeAt(0) : r.kind === "prefixed" ? r.prefix.charCodeAt(0) : 0;
  if (qb) push("quoteByte", "quote_byte", String(qb));
  if (r.kind === "prefixed" && r.closeByte) {
    push("closeByte", "close_byte", String(r.closeByte.charCodeAt(0)));
  }

  for (const [tsKey] of FLAG_DEFS) {
    if ((r as Record<string, unknown>)[tsKey]) flags.push(tsKey);
  }
  if (flags.length > 0) {
    push("flags", "flags", flags.map((fk) => formatFlagName(target, fk)).join(" | "));
  }

  if (target === "rust") {
    f.push("..m::R");
    return `m::Rule { ${f.join(", ")} }`;
  }
  if (target === "go") return `{${f.join(", ")}}`;
  if (target === "zig") return `.{ ${f.join(", ")} }`;
  return `{ ${f.join(", ")} }`;
}

function buildLangRulePool(
  target: TargetId,
  lang: ModalLangSpec,
  modeIdx: ReadonlyMap<string, number>,
): { pool: string[]; modeRuleIndices: number[][] } {
  const pool: string[] = [];
  const byExpr = new Map<string, number>();
  const modeRuleIndices: number[][] = [];
  for (const mode of lang.modes) {
    const idxs: number[] = [];
    for (const r of mode.rules) {
      const expr = serializeRule(target, r, modeIdx);
      let idx = byExpr.get(expr);
      if (idx === undefined) {
        idx = pool.length;
        byExpr.set(expr, idx);
        pool.push(expr);
      }
      idxs.push(idx);
    }
    modeRuleIndices.push(idxs);
  }
  return { pool, modeRuleIndices };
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
    const { pool, modeRuleIndices } = buildLangRulePool("go", spec, modeIdx);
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
    lines.push("\t},", "\trules: []modalRuleSpec{");
    for (const expr of pool) lines.push(`\t\t${expr},`);
    lines.push("\t},", "\tmodes: []modalModeSpec{");
    spec.modes.forEach((m, mi) => {
      lines.push("\t\t{");
      if (m.defaultKind && m.defaultKind !== "plain") {
        lines.push(`\t\t\tdefaultKind: ${tokName("go", m.defaultKind)},`);
      }
      if (m.skipSpaces) lines.push("\t\t\tskipSpaces: true,");
      const nlt = formatTrans("go", m.newlineTrans, modeIdx);
      if (nlt) lines.push(`\t\t\tnewlineTrans: ${nlt},`);
      const dt = formatTrans("go", m.defaultTrans, modeIdx);
      if (dt) lines.push(`\t\t\tdefaultTrans: ${dt},`);
      lines.push(`\t\t\trules: []uint8{${modeRuleIndices[mi]!.join(", ")}},`, "\t\t},");
    });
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
    "use crate::{Grammar, TokenKind as T};",
  ];
  for (const { spec, modeIdx } of resolved) {
    const cfg = `#[cfg(feature = "lang-${spec.group}")]`;
    const upper = spec.name.toUpperCase();
    const { pool, modeRuleIndices } = buildLangRulePool("rust", spec, modeIdx);
    lines.push("", cfg, `static SPEC_${upper}: m::Spec = m::Spec {`);
    lines.push(`    name: ${JSON.stringify(spec.name)},`);
    const aliases = spec.aliases?.map((a) => JSON.stringify(a)).join(", ") ?? "";
    lines.push(`    aliases: &[${aliases}],`, "    tables: &[");
    for (const ts of spec.tables) {
      const gs = ts.groups
        .map(([k, w]) => `(${tokName("rust", k)}, ${JSON.stringify(w)})`)
        .join(", ");
      lines.push(`        m::Table { fold_case: ${!!ts.foldCase}, groups: &[${gs}] },`);
    }
    lines.push("    ],", "    rules: &[");
    for (const expr of pool) lines.push(`        ${expr},`);
    lines.push("    ],", "    modes: &[");
    spec.modes.forEach((mode, mi) => {
      const mf: string[] = [];
      if (mode.defaultKind && mode.defaultKind !== "plain") {
        mf.push(`default_kind: ${tokName("rust", mode.defaultKind)}`);
      }
      if (mode.skipSpaces) mf.push("skip_spaces: true");
      const nlt = formatTrans("rust", mode.newlineTrans, modeIdx);
      if (nlt) mf.push(`newline_trans: ${nlt}`);
      const dt = formatTrans("rust", mode.defaultTrans, modeIdx);
      if (dt) mf.push(`default_trans: ${dt}`);
      mf.push(`rules: &[${modeRuleIndices[mi]!.join(", ")}]`);
      lines.push(`        m::Mode { ${mf.join(", ")}, ..m::M },`);
    });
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
    "  buildModalGrammar,",
    "  CC,",
    "  NumStyle,",
    "  RF,",
    "  RuleKind,",
    "  TR_STAY,",
    "  TransOp,",
    '} from "./modal.js";',
  ];
  for (const { spec, modeIdx } of resolved) {
    const varName = `spec${pascalCase(spec.name)}`;
    const { pool, modeRuleIndices } = buildLangRulePool("ts", spec, modeIdx);
    lines.push("", `const ${varName} = {`, `  name: ${JSON.stringify(spec.name)},`);
    if (spec.aliases?.length) lines.push(`  aliases: ${JSON.stringify(spec.aliases)},`);
    lines.push("  tables: [");
    for (const ts of spec.tables) {
      const gs = ts.groups
        .map(([k, w]) => `{ kind: ${tokName("ts", k)}, words: ${JSON.stringify(w)} }`)
        .join(", ");
      lines.push(`    { foldCase: ${!!ts.foldCase}, groups: [${gs}] },`);
    }
    lines.push("  ],", "  rules: [");
    for (const expr of pool) lines.push(`    ${expr},`);
    lines.push("  ],", "  modes: [");
    spec.modes.forEach((m, mi) => {
      lines.push("    {");
      if (m.defaultKind && m.defaultKind !== "plain") {
        lines.push(`      defaultKind: ${tokName("ts", m.defaultKind)},`);
      }
      if (m.skipSpaces) lines.push("      skipSpaces: true,");
      const nlt = formatTrans("ts", m.newlineTrans, modeIdx);
      if (nlt) lines.push(`      newlineTrans: ${nlt},`);
      const dt = formatTrans("ts", m.defaultTrans, modeIdx);
      if (dt) lines.push(`      defaultTrans: ${dt},`);
      lines.push(`      rules: [${modeRuleIndices[mi]!.join(", ")}],`, "    },");
    });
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
    const { pool, modeRuleIndices } = buildLangRulePool("zig", spec, modeIdx);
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
    lines.push("    },", "    .rules = &.{");
    for (const expr of pool) lines.push(`        ${expr},`);
    lines.push("    },", "    .modes = &.{");
    spec.modes.forEach((m, mi) => {
      lines.push("        .{");
      if (m.defaultKind && m.defaultKind !== "plain") {
        lines.push(`            .default_kind = ${tokName("zig", m.defaultKind)},`);
      }
      if (m.skipSpaces) lines.push("            .skip_spaces = true,");
      const nlt = formatTrans("zig", m.newlineTrans, modeIdx);
      if (nlt) lines.push(`            .newline_trans = ${nlt},`);
      const dt = formatTrans("zig", m.defaultTrans, modeIdx);
      if (dt) lines.push(`            .default_trans = ${dt},`);
      lines.push(`            .rules = &.{ ${modeRuleIndices[mi]!.join(", ")} },`, "        },");
    });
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
