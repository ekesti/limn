import type { RangeMask } from "../../syntax/mask.ts";
import type { LangMeta, PatAssertKind, TokenKey } from "../../syntax/schema.ts";
import { VMOp, type VMQuotedEsc, type VMWordCheckWhen } from "./vm-format.ts";

export type { RangeMask } from "../../syntax/mask.ts";
export {
  LANG_GROUPS,
  type LangGroup,
  type LangMeta,
  type PatAssertKind,
  TOKEN_KIND_ID,
  type TokenKey,
} from "../../syntax/schema.ts";

export type TransSpec =
  | { readonly op: "stay" }
  | { readonly op: "set"; readonly mode: string }
  | { readonly op: "push"; readonly mode: string; readonly retMode?: string }
  | { readonly op: "pop"; readonly mode?: string }
  | { readonly op: "reset"; readonly mode: string }
  | { readonly op: "popReconsume" }
  | { readonly op: "setReconsume"; readonly mode: string };

export interface KindTransDef {
  readonly kind: TokenKey;
  readonly trans: TransSpec;
}

export interface WordTransDef {
  readonly word: string;
  readonly trans?: TransSpec;
}

export interface WordCheckDef {
  readonly when: VMWordCheckWhen;
  readonly kind: TokenKey;
  readonly skipTable?: number;
  readonly guardMask: RangeMask;
  readonly node: PatNode;
  readonly consume?: boolean;
  readonly noSpace?: boolean;
  readonly trans?: TransSpec;
}

export interface WordTableDef {
  readonly foldCase?: boolean;
  readonly groups: ReadonlyArray<readonly [kind: TokenKey, words: string]>;
}

export interface RuleCommon {
  readonly atLineStart?: boolean;
  readonly prevMask?: RangeMask;
  readonly prevInvert?: boolean;
  readonly trans?: TransSpec;
}

export interface NumSuffixDef {
  readonly guardMask: RangeMask;
  readonly node: PatNode;
}

export type RuleDef = RuleCommon &
  (
    | {
        readonly op: VMOp.Lit;
        readonly lits: readonly string[];
        readonly emit?: TokenKey;
        readonly caseInsensitive?: boolean;
        readonly requireSpaceAfter?: boolean;
        readonly nextMask?: RangeMask;
      }
    | {
        readonly op: VMOp.Word;
        readonly startMask: RangeMask;
        readonly contMask: RangeMask;
        readonly requireTableHit?: boolean;
        readonly callParenSpaces?: boolean;
        readonly camelType?: boolean;
        readonly table?: number;
        readonly kindTrans?: KindTransDef;
        readonly wordTrans?: readonly WordTransDef[];
        readonly fallbackKind?: TokenKey;
        readonly checks?: readonly WordCheckDef[];
      }
    | {
        readonly op: VMOp.Number;
        readonly dotLeading?: boolean;
        readonly suffix?: NumSuffixDef;
      }
    | {
        readonly op: VMOp.Quoted;
        readonly quoteByte: number;
        readonly emit?: TokenKey;
        readonly escape: VMQuotedEsc;
        readonly escFlags?: number;
        readonly prefix?: string;
        readonly prefixFold?: boolean;
        readonly multiline?: boolean;
        readonly triple?: boolean;
      }
    | {
        readonly op: VMOp.Comment;
        readonly block: boolean;
        readonly lits?: readonly string[];
        readonly open?: string;
        readonly close?: string;
        readonly nested?: boolean;
      }
    | {
        readonly op: VMOp.Pat;
        readonly firstMask: RangeMask;
        readonly node: PatNode;
      }
  );

export interface ModeDef {
  readonly name: string;
  readonly defaultKind?: TokenKey;
  readonly skipSpaces?: boolean;
  readonly newlineTrans?: TransSpec;
  readonly defaultTrans?: TransSpec;
  readonly rules: readonly RuleDef[];
}

export interface TableOverrideDef {
  readonly replace: WordTableDef;
  readonly with: WordTableDef;
}

export interface LangSpec extends LangMeta {
  readonly aliases?: readonly string[];
  readonly internal?: boolean;
  readonly baseLang?: string;
  readonly entryMode?: string;
  readonly tableOverrides?: readonly TableOverrideDef[];
  readonly tables: readonly WordTableDef[];
  readonly modes: readonly ModeDef[];
}

export type PatNode =
  | { readonly p: "lit"; readonly s: string; readonly fold?: boolean }
  | { readonly p: "cls"; readonly mask: RangeMask }
  | {
      readonly p: "span";
      readonly mask: RangeMask;
      readonly min?: number;
      readonly max?: number;
    }
  | { readonly p: "anyUtf8" }
  | { readonly p: "assert"; readonly kind: PatAssertKind }
  | { readonly p: "seq"; readonly items: readonly PatNode[] }
  | { readonly p: "choice"; readonly alts: readonly PatNode[] }
  | { readonly p: "opt"; readonly item: PatNode }
  | { readonly p: "repeat"; readonly item: PatNode; readonly min?: number }
  | { readonly p: "look"; readonly item: PatNode; readonly neg?: boolean }
  | { readonly p: "mark"; readonly slot: string }
  | {
      readonly p: "emit";
      readonly a: string;
      readonly b: string;
      readonly kind: TokenKey;
      readonly trimRight?: boolean;
    }
  | {
      readonly p: "token";
      readonly body: PatNode;
      readonly kind: TokenKey;
      readonly trimRight?: boolean;
    }
  | {
      readonly p: "emitTable";
      readonly a: string;
      readonly b: string;
      readonly lookupA: string;
      readonly lookupB: string;
      readonly table: number;
      readonly fallback: TokenKey;
      readonly trimRight?: boolean;
      readonly requireHit?: boolean;
    }
  | {
      readonly p: "embed";
      readonly a: string;
      readonly b: string;
      readonly direct?: string;
      readonly selfMode?: string;
      readonly fallback?: TokenKey;
      readonly lookup?: string;
      readonly captureSlots?: readonly [string, string];
    }
  | {
      readonly p: "embedBody";
      readonly body: PatNode;
      readonly direct?: string;
      readonly selfMode?: string;
      readonly fallback?: TokenKey;
      readonly lookup?: string;
    }
  | {
      readonly p: "balanced";
      readonly open: string;
      readonly close: string;
      readonly requireClose?: boolean;
      readonly stopMask?: RangeMask;
      readonly skipGuardMask?: RangeMask;
      readonly skip?: PatNode;
      readonly innerEndSlot?: string;
      readonly outerEndSlot?: string;
    }
  | {
      readonly p: "until";
      readonly close: string;
      readonly fold?: boolean;
      readonly afterMask?: RangeMask;
      readonly consumeClose?: boolean;
      readonly endSlot?: string;
    }
  | {
      readonly p: "scanDelimClose";
      readonly capA: string;
      readonly capB: string;
      readonly pre: string;
      readonly postByte: number;
      readonly singleLine?: boolean;
      readonly bodyEndSlot?: string;
      readonly closeEndSlot?: string;
    }
  | {
      readonly p: "scanLineClose";
      readonly capA: string;
      readonly capB: string;
      readonly flags: number;
      readonly maxLead: number;
      readonly bodyEndSlot?: string;
      readonly closeEndSlot?: string;
    }
  | {
      readonly p: "scanIndentBlock";
      readonly blockStartSlot: string;
      readonly indentA?: string;
      readonly indentB?: string;
      readonly prefixByte: number;
      readonly bodyStartSlot: string;
      readonly bodyEndSlot: string;
    }
  | { readonly p: "setLimit"; readonly maxBytes: number }
  | { readonly p: "stdNum" }
  | { readonly p: "scanEscape"; readonly flags?: number };

/** Pre-order traversal over every `PatNode` in a pattern tree (including `balanced.skip`). */
export function walkPat(
  node: PatNode,
  visit: (node: PatNode) => void,
  opts?: { readonly descendBalancedSkip?: boolean },
): void {
  const descendSkip = opts?.descendBalancedSkip ?? true;
  visit(node);
  switch (node.p) {
    case "seq":
      for (const item of node.items) walkPat(item, visit, opts);
      break;
    case "choice":
      for (const alt of node.alts) walkPat(alt, visit, opts);
      break;
    case "opt":
    case "repeat":
    case "look":
      walkPat(node.item, visit, opts);
      break;
    case "token":
    case "embedBody":
      walkPat(node.body, visit, opts);
      break;
    case "balanced":
      if (descendSkip && node.skip) walkPat(node.skip, visit, opts);
      break;
    default:
      break;
  }
}

export interface PatBindings {
  readonly direct: string[];
  readonly selfModes: string[];
}

/** Collects all direct embed names and `selfMode` targets referenced within a `PatNode`. */
export function collectPatBindings(node: PatNode): PatBindings {
  const direct: string[] = [];
  const selfModes: string[] = [];
  walkPat(node, (n) => {
    if (n.p === "embed" || n.p === "embedBody") {
      if (n.direct) direct.push(n.direct);
      if (n.selfMode) selfModes.push(n.selfMode);
    }
  });
  return { direct, selfModes };
}

/** Visits every `PatNode` attached to a rule (pattern body, number suffix, or word checks). */
export function forEachRulePat(
  rule: RuleDef,
  visit: (node: PatNode, label: string) => void,
): void {
  if (rule.op === VMOp.Pat) {
    visit(rule.node, "");
  } else if (rule.op === VMOp.Number && rule.suffix) {
    visit(rule.suffix.node, ".suffix");
  } else if (rule.op === VMOp.Word && rule.checks) {
    for (let i = 0; i < rule.checks.length; i++) {
      visit(rule.checks[i]!.node, `.check[${i}]`);
    }
  }
}

/** Visits every `TransSpec` referenced by a mode (mode defaults + all rule transitions). */
export function forEachModeTrans(
  mode: ModeDef,
  visit: (t: TransSpec) => void,
): void {
  if (mode.newlineTrans) visit(mode.newlineTrans);
  if (mode.defaultTrans) visit(mode.defaultTrans);
  for (const rule of mode.rules) {
    if (rule.trans) visit(rule.trans);
    if (rule.op === VMOp.Word) {
      if (rule.kindTrans?.trans) visit(rule.kindTrans.trans);
      for (const wt of rule.wordTrans ?? []) {
        if (wt.trans) visit(wt.trans);
      }
      for (const chk of rule.checks ?? []) {
        if (chk.trans) visit(chk.trans);
      }
    }
  }
}

/** Visits every `PatNode` inside a mode. */
export function forEachModePat(
  mode: ModeDef,
  visit: (node: PatNode) => void,
): void {
  for (const rule of mode.rules) {
    forEachRulePat(rule, (node) => visit(node));
  }
}

/** Collects extra entry modes referenced by `baseLang` derived grammars. */
export function collectDerivedEntryModes(
  langs: readonly LangSpec[],
): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const lang of langs) {
    if (lang.baseLang && lang.entryMode) {
      let set = out.get(lang.baseLang);
      if (!set) {
        set = new Set();
        out.set(lang.baseLang, set);
      }
      set.add(lang.entryMode);
    }
  }
  return out;
}

export function wordTableKey(tbl: WordTableDef): string {
  return JSON.stringify([!!tbl.foldCase, tbl.groups]);
}

/** Applies `tableOverrides` onto `base.tables`, returning the resolved tables for a derived lang. */
export function resolveDerivedTables(
  lang: LangSpec,
  base: LangSpec,
): WordTableDef[] {
  const out = [...base.tables];
  if (!lang.tableOverrides?.length) return out;
  const idxByKey = new Map<string, number>();
  for (let i = 0; i < base.tables.length; i++) {
    idxByKey.set(wordTableKey(base.tables[i]!), i);
  }
  for (const ov of lang.tableOverrides) {
    const idx = idxByKey.get(wordTableKey(ov.replace));
    if (idx === undefined) {
      throw new Error(
        `${lang.name}: tableOverride does not match any table in baseLang ${base.name}`,
      );
    }
    if (!!ov.with.foldCase !== !!base.tables[idx]!.foldCase) {
      throw new Error(
        `${lang.name}: tableOverride foldCase mismatch for baseLang ${base.name} table #${idx}`,
      );
    }
    out[idx] = ov.with;
  }
  return out;
}

/** Collects extra table words introduced by `baseLang` derived grammars with `tableOverrides`. */
export function collectDerivedTableWords(
  langs: readonly LangSpec[],
): Map<string, Map<number, Set<string>>> {
  const byName = new Map(langs.map((l) => [l.name, l]));
  const out = new Map<string, Map<number, Set<string>>>();
  for (const lang of langs) {
    if (!lang.baseLang || !lang.tableOverrides?.length) continue;
    const base = byName.get(lang.baseLang);
    if (!base) continue;
    const idxByKey = new Map<string, number>();
    for (let i = 0; i < base.tables.length; i++) {
      idxByKey.set(wordTableKey(base.tables[i]!), i);
    }
    let perTable = out.get(base.name);
    if (!perTable) {
      perTable = new Map();
      out.set(base.name, perTable);
    }
    for (const ov of lang.tableOverrides) {
      const idx = idxByKey.get(wordTableKey(ov.replace));
      if (idx === undefined) continue;
      let words = perTable.get(idx);
      if (!words) {
        words = new Set();
        perTable.set(idx, words);
      }
      const fold = !!ov.with.foldCase;
      for (const [, ws] of ov.with.groups) {
        for (const w of ws.split(/\s+/)) {
          if (w) words.add(fold ? w.toLowerCase() : w);
        }
      }
    }
  }
  return out;
}
