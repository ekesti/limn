import type { LangMeta, TokenKey } from "../../tools/compiler/ir.ts";
import { type CharSet, cs } from "./charset.ts";
import { p, type PatInput, type Pattern, toPattern } from "./pattern.ts";
import { type WordTable, words } from "./words.ts";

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
}

export type EscapeMode = "none" | "backslash-skip" | "backslash" | "doubled";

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
        readonly escape: EscapeMode;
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
        readonly words?: WordTable;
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
  readonly rustCfg?: string;
}

/** High-level declarative language specification lowered to VM IR. */
export interface SyntaxLang extends SyntaxLangMeta {
  readonly baseLang?: string;
  readonly entryMode?: string;
  readonly modes: readonly SyntaxModeDef[];
}

export const CODE_PUNCT = ["{", "}", "(", ")", "[", "]", ",", ";", ":"] as const;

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

/** Default word table highlighted inside comments (`TODO`/`FIXME`/`BUG`/`XXX`/`HACK`). */
export const COMMENT_TODO_WORDS = words({ err: "TODO FIXME BUG XXX HACK" });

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
  readonly fallback?: TokenKey;
  readonly kindTrans?: SyntaxKindTrans;
  readonly wordTrans?: readonly SyntaxWordTrans[];
  readonly checks?: ReadonlyArray<{
    readonly when: "beforeTable" | "onTableHit" | "onFallback";
    readonly match: PatInput;
    readonly emit?: TokenKey;
    readonly skipTable?: WordTable;
    readonly consume?: boolean;
    readonly noSpace?: boolean;
  }>;
}

export function ident(opts?: IdentOpts): SyntaxRule {
  return {
    r: "ident",
    start: opts?.start ?? cs.identStart,
    cont: opts?.cont ?? cs.identCont,
    table: opts?.table,
    requireTableHit: opts?.requireTableHit,
    callParen: opts?.callParen,
    fallback: opts?.fallback,
    kindTrans: opts?.kindTrans,
    wordTrans: opts?.wordTrans,
    checks: opts?.checks?.map((c) => ({
      when: c.when,
      match: toPattern(c.match),
      emit: c.emit ?? "plain",
      skipTable: c.skipTable,
      consume: c.consume,
      noSpace: c.noSpace,
    })),
    atLineStart: opts?.atLineStart,
    prevIn: opts?.prevIn,
    prevNot: opts?.prevNot,
    trans: opts?.trans,
  };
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
  readonly escape?: EscapeMode;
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
    escape: opts?.escape ?? "none",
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
  opts?: SyntaxRuleCommon & { readonly words?: WordTable | false },
): SyntaxRule {
  return {
    r: "comment",
    block: false,
    lits: typeof prefixes === "string" ? [prefixes] : prefixes,
    words: opts?.words === false ? undefined : (opts?.words ?? COMMENT_TODO_WORDS),
    atLineStart: opts?.atLineStart,
    prevIn: opts?.prevIn,
    prevNot: opts?.prevNot,
    trans: opts?.trans,
  };
}

export function blockComment(
  open: string,
  close: string,
  opts?: SyntaxRuleCommon & { readonly nested?: boolean; readonly words?: WordTable | false },
): SyntaxRule {
  return {
    r: "comment",
    block: true,
    open,
    close,
    nested: opts?.nested,
    words: opts?.words === false ? undefined : (opts?.words ?? COMMENT_TODO_WORDS),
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
