import type { LangMeta, TokenKey } from "../schema.ts";
import { esc, type EscapeSpec } from "./escape.ts";
import { type CharSet, cs } from "./charset.ts";
import { p, type PatInput, type Pattern, toPattern } from "./pattern.ts";
import type { WordTable } from "./words.ts";

/** Typed handle to a mode declared inside `defineLang`. */
export interface ModeRef {
  readonly __brand: "ModeRef";
  readonly name: string;
}

export type ModeTarget = ModeRef | string;

export type Trans =
  | { readonly op: "stay" }
  | { readonly op: "set"; readonly mode: ModeTarget }
  | { readonly op: "push"; readonly mode: ModeTarget; readonly retMode?: ModeTarget }
  | { readonly op: "pop"; readonly mode?: ModeTarget }
  | { readonly op: "reset"; readonly mode: ModeTarget }
  | { readonly op: "popReconsume" }
  | { readonly op: "setReconsume"; readonly mode: ModeTarget };

/** Mode transition constructors (work with typed `ModeRef` handles). */
export const trans = {
  stay: (): Trans => ({ op: "stay" }),
  to: (mode: ModeTarget): Trans => ({ op: "set", mode }),
  push: (mode: ModeTarget, opts?: { readonly returnTo?: ModeTarget }): Trans => ({
    op: "push",
    mode,
    retMode: opts?.returnTo,
  }),
  pop: (fallback?: ModeTarget): Trans => ({ op: "pop", mode: fallback }),
  reset: (mode: ModeTarget): Trans => ({ op: "reset", mode }),
  popReconsume: (): Trans => ({ op: "popReconsume" }),
  toReconsume: (mode: ModeTarget): Trans => ({ op: "setReconsume", mode }),
} as const;

export interface SyntaxRuleCommon {
  readonly atLineStart?: boolean;
  /** Previous byte (when pos > 0) must belong to this set. */
  readonly prevIn?: CharSet;
  /** Previous byte (when pos > 0) must NOT belong to this set. */
  readonly prevNot?: CharSet;
  readonly trans?: Trans;
}

export interface SyntaxKindTrans {
  readonly kind: TokenKey;
  readonly trans: Trans;
}

export interface SyntaxWordTrans {
  readonly word: string;
  readonly trans?: Trans;
}

export interface SyntaxWordCheck {
  readonly when: "beforeTable" | "onTableHit" | "onFallback";
  readonly match: Pattern;
  readonly emit: TokenKey;
  readonly skipTable?: WordTable;
  readonly consume?: boolean;
  readonly noSpace?: boolean;
  readonly trans?: Trans;
}

/** Lowers an `EscapeSpec` into the corresponding rule inside a string mode (if any). */
export function escapeRule(spec: EscapeSpec, close: string): SyntaxRule | undefined {
  switch (spec.k) {
    case "none":
      return undefined;
    case "doubled":
      return lit(close + close, "esc");
    case "skip":
      return lit(["\\\\", `\\${close[0]!}`], "str");
    case "backslash":
      return rule(p.escape(spec).emit("esc"));
  }
}

export type SyntaxRule = SyntaxRuleCommon &
  (
    | {
        readonly r: "lit";
        readonly lits: readonly string[];
        readonly emit?: TokenKey;
        readonly foldCase?: boolean;
        readonly requireSpaceAfter?: boolean;
        readonly nextIn?: CharSet;
      }
    | {
        readonly r: "ident";
        readonly start: CharSet;
        readonly cont: CharSet;
        readonly table?: WordTable;
        readonly requireTableHit?: boolean;
        readonly callParen?: boolean;
        readonly camelType?: boolean;
        readonly fallback?: TokenKey;
        readonly kindTrans?: SyntaxKindTrans;
        readonly wordTrans?: readonly SyntaxWordTrans[];
        readonly checks?: readonly SyntaxWordCheck[];
      }
    | {
        readonly r: "number";
        readonly dotLeading?: boolean;
        readonly suffix?: Pattern;
      }
    | {
        readonly r: "string";
        readonly quote: string;
        readonly emit: TokenKey;
        readonly escape: EscapeSpec;
        readonly prefix?: string;
        readonly prefixFold?: boolean;
        readonly multiline?: boolean;
        readonly triple?: boolean;
      }
    | {
        readonly r: "comment";
        readonly block: boolean;
        readonly lits?: readonly string[];
        readonly open?: string;
        readonly close?: string;
        readonly nested?: boolean;
      }
    | {
        readonly r: "pat";
        readonly pattern: Pattern;
      }
  );

export interface SyntaxModeDef {
  readonly name: string;
  readonly defaultKind?: TokenKey;
  readonly skipSpaces?: boolean;
  readonly newlineTrans?: Trans;
  readonly defaultTrans?: Trans;
  readonly rules: readonly SyntaxRule[];
}

export interface SyntaxLangMeta extends LangMeta {
  readonly aliases?: readonly string[];
  readonly internal?: boolean;
}

export interface SyntaxTableOverride {
  readonly replace: WordTable;
  readonly with: WordTable;
}

/** High-level declarative language specification lowered to VM IR. */
export interface SyntaxLang extends SyntaxLangMeta {
  readonly baseLang?: string;
  readonly entryMode?: string;
  readonly tableOverrides?: readonly SyntaxTableOverride[];
  readonly modes: readonly SyntaxModeDef[];
}

export const CODE_OPER = [
  "+",
  "-",
  "*",
  "/",
  "%",
  "&",
  "|",
  "^",
  "~",
  "!",
  "=",
  "<",
  ">",
  "?",
] as const;

export function lit(
  lits: string | readonly string[],
  emit?: TokenKey,
  opts?: SyntaxRuleCommon & {
    readonly foldCase?: boolean;
    readonly requireSpaceAfter?: boolean;
    readonly nextIn?: CharSet;
  },
): SyntaxRule {
  return {
    r: "lit",
    lits: typeof lits === "string" ? [lits] : lits,
    emit,
    foldCase: opts?.foldCase,
    requireSpaceAfter: opts?.requireSpaceAfter,
    nextIn: opts?.nextIn,
    atLineStart: opts?.atLineStart,
    prevIn: opts?.prevIn,
    prevNot: opts?.prevNot,
    trans: opts?.trans,
  };
}

export interface IdentOpts extends SyntaxRuleCommon {
  readonly start?: CharSet;
  readonly cont?: CharSet;
  readonly table?: WordTable;
  readonly requireTableHit?: boolean;
  readonly callParen?: boolean;
  readonly camelType?: boolean;
  readonly fallback?: TokenKey;
  readonly kindTrans?: SyntaxKindTrans;
  readonly wordTrans?: readonly SyntaxWordTrans[];
  readonly checks?: readonly WordCheckInput[];
}

export interface WordCheckInput {
  readonly when: "beforeTable" | "onTableHit" | "onFallback";
  readonly match: PatInput;
  readonly emit?: TokenKey;
  readonly skipTable?: WordTable;
  readonly consume?: boolean;
  readonly noSpace?: boolean;
  readonly trans?: Trans;
}

export interface WordCheckOpts {
  readonly consume?: boolean;
  readonly noSpace?: boolean;
  readonly trans?: Trans;
}

export interface RuleLike {
  toRule(): SyntaxRule;
}

export type RuleInput = SyntaxRule | RuleLike;

/** Converts a `SyntaxRule` or `RuleLike` builder into a `SyntaxRule`. */
export function toRule(input: RuleInput): SyntaxRule {
  return "toRule" in input ? input.toRule() : input;
}

function normalizeCheck(c: WordCheckInput): SyntaxWordCheck {
  return {
    when: c.when,
    match: toPattern(c.match),
    emit: c.emit ?? "plain",
    skipTable: c.skipTable,
    consume: c.consume,
    noSpace: c.noSpace,
    trans: c.trans,
  };
}

interface IdentData {
  readonly start: CharSet;
  readonly cont: CharSet;
  readonly table?: WordTable;
  readonly requireTableHit?: boolean;
  readonly callParen?: boolean;
  readonly camelType?: boolean;
  readonly fallback?: TokenKey;
  readonly kindTrans?: SyntaxKindTrans;
  readonly wordTrans: readonly SyntaxWordTrans[];
  readonly checks: readonly SyntaxWordCheck[];
  readonly atLineStart?: boolean;
  readonly prevIn?: CharSet;
  readonly prevNot?: CharSet;
  readonly trans?: Trans;
}

/** Immutable fluent builder for `ident` rules, supporting shared base derivation and typed checks/transitions. */
export class IdentBuilder implements RuleLike {
  private readonly _d: IdentData;

  constructor(data: IdentData) {
    this._d = data;
  }

  private with(patch: Partial<IdentData>): IdentBuilder {
    return new IdentBuilder({ ...this._d, ...patch });
  }

  /** Sets the identifier start character set. */
  start(set: CharSet): IdentBuilder {
    return this.with({ start: set });
  }

  /** Sets the identifier continuation character set. */
  cont(set: CharSet): IdentBuilder {
    return this.with({ cont: set });
  }

  /** Sets both start and continuation character sets (`cont` defaults to `start`). */
  chars(start: CharSet, cont: CharSet = start): IdentBuilder {
    return this.with({ start, cont });
  }

  /** Sets the keyword/type/constant lookup table. */
  table(table: WordTable, opts?: { readonly requireHit?: boolean }): IdentBuilder {
    return this.with({
      table,
      requireTableHit: opts?.requireHit ?? this._d.requireTableHit,
    });
  }

  /** Highlights identifiers immediately followed by `(` as `"func"`. */
  callParen(enabled = true): IdentBuilder {
    return this.with({ callParen: enabled });
  }

  /** Highlights UpperCamelCase identifiers (`[A-Z]` with at least one `[a-z]`) as `"type"`. */
  camelType(enabled = true): IdentBuilder {
    return this.with({ camelType: enabled });
  }

  /** Sets the fallback token kind for unmatched identifiers. */
  fallback(kind: TokenKey): IdentBuilder {
    return this.with({ fallback: kind });
  }

  /** Transitions whenever the matched word classifies as `kind`. */
  onKind(kind: TokenKey, tr: Trans): IdentBuilder {
    return this.with({ kindTrans: { kind, trans: tr } });
  }

  /** Adds a per-word transition (appended to any existing word transitions). */
  onWord(word: string, tr?: Trans): IdentBuilder {
    return this.with({ wordTrans: [...this._d.wordTrans, { word, trans: tr }] });
  }

  /** Adds transitions for a list of words sharing the same target transition. */
  onWords(words: readonly string[], tr?: Trans): IdentBuilder {
    if (words.length === 0) return this;
    return this.with({
      wordTrans: [...this._d.wordTrans, ...words.map((word) => ({ word, trans: tr }))],
    });
  }

  /** Appends a lookahead check run before table lookup. */
  beforeTable(match: PatInput, emit: TokenKey = "plain", opts?: WordCheckOpts): IdentBuilder {
    return this.checks({ when: "beforeTable", match, emit, ...opts });
  }

  /** Appends a lookahead check run after a table hit (optionally skipping a hard-keyword table). */
  onTableHit(
    match: PatInput,
    emit: TokenKey = "plain",
    opts?: WordCheckOpts & { readonly skipTable?: WordTable },
  ): IdentBuilder {
    return this.checks({ when: "onTableHit", match, emit, ...opts });
  }

  /** Appends a lookahead check run on fallback (table miss). */
  onFallback(match: PatInput, emit: TokenKey = "plain", opts?: WordCheckOpts): IdentBuilder {
    return this.checks({ when: "onFallback", match, emit, ...opts });
  }

  /** Appends one or more word checks. */
  checks(...items: readonly WordCheckInput[]): IdentBuilder {
    if (items.length === 0) return this;
    return this.with({ checks: [...this._d.checks, ...items.map(normalizeCheck)] });
  }

  /** Restricts this rule to line start. */
  atLineStart(enabled = true): IdentBuilder {
    return this.with({ atLineStart: enabled });
  }

  /** Restricts the previous byte (when `pos > 0`) to `set`. */
  prevIn(set: CharSet): IdentBuilder {
    return this.with({ prevIn: set });
  }

  /** Forbids the previous byte (when `pos > 0`) from belonging to `set`. */
  prevNot(set: CharSet): IdentBuilder {
    return this.with({ prevNot: set });
  }

  /** Sets the default transition after matching an identifier. */
  trans(tr: Trans | undefined): IdentBuilder {
    return this.with({ trans: tr });
  }

  /** Compiles this builder into an `ident` `SyntaxRule`. */
  toRule(): SyntaxRule {
    return {
      r: "ident",
      start: this._d.start,
      cont: this._d.cont,
      table: this._d.table,
      requireTableHit: this._d.requireTableHit,
      callParen: this._d.callParen,
      camelType: this._d.camelType,
      fallback: this._d.fallback,
      kindTrans: this._d.kindTrans,
      wordTrans: this._d.wordTrans.length > 0 ? this._d.wordTrans : undefined,
      checks: this._d.checks.length > 0 ? this._d.checks : undefined,
      atLineStart: this._d.atLineStart,
      prevIn: this._d.prevIn,
      prevNot: this._d.prevNot,
      trans: this._d.trans,
    };
  }
}

/** Creates an immutable `IdentBuilder` (optionally seeded from `IdentOpts`). */
export function identRule(opts?: IdentOpts): IdentBuilder {
  return new IdentBuilder({
    start: opts?.start ?? cs.identStart,
    cont: opts?.cont ?? cs.identCont,
    table: opts?.table,
    requireTableHit: opts?.requireTableHit,
    callParen: opts?.callParen,
    camelType: opts?.camelType,
    fallback: opts?.fallback,
    kindTrans: opts?.kindTrans,
    wordTrans: opts?.wordTrans ? [...opts.wordTrans] : [],
    checks: opts?.checks ? opts.checks.map(normalizeCheck) : [],
    atLineStart: opts?.atLineStart,
    prevIn: opts?.prevIn,
    prevNot: opts?.prevNot,
    trans: opts?.trans,
  });
}

export function ident(opts?: IdentOpts): SyntaxRule {
  return identRule(opts).toRule();
}

export function hyphenIdent(opts?: IdentOpts): SyntaxRule {
  return ident({
    ...opts,
    cont: opts?.cont ?? cs.hyphenIdent,
  });
}

export function number(
  opts?: SyntaxRuleCommon & {
    readonly dotLeading?: boolean;
    readonly suffix?: PatInput;
  },
): SyntaxRule {
  return {
    r: "number",
    dotLeading: opts?.dotLeading,
    suffix:
      opts?.suffix !== undefined
        ? p.seq(toPattern(opts.suffix), p.notLook(p.char(cs.identCont)))
        : undefined,
    atLineStart: opts?.atLineStart,
    prevIn: opts?.prevIn,
    prevNot: opts?.prevNot,
    trans: opts?.trans,
  };
}

export interface StringRuleOpts extends SyntaxRuleCommon {
  readonly escape?: EscapeSpec;
  readonly emit?: TokenKey;
  readonly multiline?: boolean;
  readonly triple?: boolean;
  readonly prefix?: string | { readonly text: string; readonly fold?: boolean };
}

export function string(quote: string, opts?: StringRuleOpts): SyntaxRule {
  const prefix =
    typeof opts?.prefix === "string" ? opts.prefix : opts?.prefix?.text;
  const prefixFold =
    typeof opts?.prefix === "object" ? opts.prefix.fold : undefined;
  return {
    r: "string",
    quote,
    emit: opts?.emit ?? "str",
    escape: opts?.escape ?? esc.none,
    prefix,
    prefixFold,
    multiline: opts?.multiline,
    triple: opts?.triple,
    atLineStart: opts?.atLineStart,
    prevIn: opts?.prevIn,
    prevNot: opts?.prevNot,
    trans: opts?.trans,
  };
}

export function lineComment(
  prefixes: string | readonly string[],
  opts?: SyntaxRuleCommon,
): SyntaxRule {
  return {
    r: "comment",
    block: false,
    lits: typeof prefixes === "string" ? [prefixes] : prefixes,
    atLineStart: opts?.atLineStart,
    prevIn: opts?.prevIn,
    prevNot: opts?.prevNot,
    trans: opts?.trans,
  };
}

export function blockComment(
  open: string,
  close: string,
  opts?: SyntaxRuleCommon & { readonly nested?: boolean },
): SyntaxRule {
  return {
    r: "comment",
    block: true,
    open,
    close,
    nested: opts?.nested,
    atLineStart: opts?.atLineStart,
    prevIn: opts?.prevIn,
    prevNot: opts?.prevNot,
    trans: opts?.trans,
  };
}

/** Creates a pattern rule whose FIRST trigger bytes are inferred automatically at compile time. */
export function rule(pattern: PatInput, opts?: SyntaxRuleCommon): SyntaxRule {
  return {
    r: "pat",
    pattern: toPattern(pattern),
    atLineStart: opts?.atLineStart,
    prevIn: opts?.prevIn,
    prevNot: opts?.prevNot,
    trans: opts?.trans,
  };
}
