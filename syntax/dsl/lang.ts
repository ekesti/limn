import type { LangMeta, TokenKey } from "../../tools/compiler/ir.ts";
import { type CharSet, cs } from "./charset.ts";
import {
  BALANCED_QUOTES,
  p,
  type PatInput,
  Pattern,
  STRICT_NUM,
  toPattern,
} from "./pattern.ts";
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

/** Mutable fluent mode builder exposed inside `defineLang`. */
export class ModeBuilder implements ModeRef {
  readonly __brand = "ModeRef" as const;
  readonly name: string;
  private _defaultKind?: TokenKey;
  private _skipSpaces = false;
  private _newlineTrans?: Trans;
  private _defaultTrans?: Trans;
  private _rules: SyntaxRule[] = [];

  constructor(name: string) {
    this.name = name;
  }

  skipSpaces(enabled = true): this {
    this._skipSpaces = enabled;
    return this;
  }

  defaultKind(kind: TokenKey): this {
    this._defaultKind = kind;
    return this;
  }

  onNewline(t: Trans): this {
    this._newlineTrans = t;
    return this;
  }

  onDefault(t: Trans): this {
    this._defaultTrans = t;
    return this;
  }

  rules(...items: readonly SyntaxRule[]): this {
    this._rules.push(...items);
    return this;
  }

  toDef(): SyntaxModeDef {
    return {
      name: this.name,
      defaultKind: this._defaultKind,
      skipSpaces: this._skipSpaces || undefined,
      newlineTrans: this._newlineTrans,
      defaultTrans: this._defaultTrans,
      rules: this._rules,
    };
  }
}

export class GrammarBuilder {
  private readonly _modes: ModeBuilder[] = [];
  private readonly _seen = new Set<string>();

  readonly stay = trans.stay;
  readonly to = trans.to;
  readonly push = trans.push;
  readonly pop = trans.pop;
  readonly reset = trans.reset;
  readonly popReconsume = trans.popReconsume;
  readonly toReconsume = trans.toReconsume;

  /** Declares a mode in order; the first declared mode is the start mode. */
  mode(name: string): ModeBuilder {
    if (this._seen.has(name)) {
      throw new Error(`duplicate mode ${JSON.stringify(name)}`);
    }
    this._seen.add(name);
    const m = new ModeBuilder(name);
    this._modes.push(m);
    return m;
  }

  /** Declares a one-shot lookahead mode (`skipSpaces` + `popReconsume` on non-match). */
  expect(name: string, ...items: readonly SyntaxRule[]): ModeBuilder {
    return this.mode(name)
      .skipSpaces()
      .onNewline(trans.pop())
      .onDefault(trans.popReconsume())
      .rules(...items);
  }

  /** Declares a string mode with optional escapes and nested interpolation expressions. */
  interpString(
    name: string,
    opts: {
      readonly close: string;
      readonly multiline?: boolean;
      readonly exprOpener?: string;
      readonly exprMode?: ModeTarget;
      readonly escLits?: readonly string[];
      readonly bareDollarIdent?: boolean;
      readonly backslashEscapes?: boolean;
      readonly backslashSkip?: boolean;
      readonly popFallback?: ModeTarget;
      readonly extraRules?: readonly SyntaxRule[];
    },
  ): ModeBuilder {
    const items: SyntaxRule[] = [];
    if (opts.escLits?.length) items.push(lit(opts.escLits, "esc"));
    if (opts.extraRules?.length) items.push(...opts.extraRules);
    if (
      opts.close.length === 3 &&
      opts.close[0] === opts.close[1] &&
      opts.close[0] === opts.close[2]
    ) {
      const q = opts.close[0]!;
      items.push(
        rule(p.seq(opts.close, p.opt(q), p.opt(q)).emit("str"), {
          trans: trans.pop(opts.popFallback),
        }),
      );
    } else {
      items.push(lit(opts.close, "str", { trans: trans.pop(opts.popFallback) }));
    }
    if (opts.exprOpener) {
      items.push(
        lit(opts.exprOpener, "kwd", {
          trans: trans.push(opts.exprMode ?? "interpExpr"),
        }),
      );
    }
    if (opts.bareDollarIdent) items.push(sigilIdent("$", { emit: "var" }));
    if (opts.backslashEscapes) items.push(rule(p.escape().emit("esc")));
    if (opts.backslashSkip) items.push(lit(["\\\\", `\\${opts.close[0]!}`], "str"));
    return this.mode(name)
      .defaultKind("str")
      .onNewline(opts.multiline ? trans.stay() : trans.pop(opts.popFallback))
      .rules(...items);
  }

  /** Declares a reusable post-`.` member access mode (method calls as `func`, suppresses keywords). */
  afterDot(opts?: {
    readonly name?: string;
    readonly start?: CharSet;
    readonly cont?: CharSet;
    readonly skipSpaces?: boolean;
    readonly prefixRules?: readonly SyntaxRule[];
    readonly checks?: IdentOpts["checks"];
  }): ModeBuilder {
    return this.mode(opts?.name ?? "afterDot")
      .skipSpaces(opts?.skipSpaces ?? true)
      .onNewline(trans.pop())
      .onDefault(trans.popReconsume())
      .rules(
        ...(opts?.prefixRules ?? []),
        ident({
          start: opts?.start,
          cont: opts?.cont,
          callParen: true,
          checks: opts?.checks,
          fallback: "plain",
          trans: trans.pop(),
        }),
      );
  }

  /** Declares a reusable mode after type-introducing keywords (`class`, `struct`, `->`). */
  typeExpect(opts?: {
    readonly name?: string;
    readonly start?: CharSet;
    readonly cont?: CharSet;
    readonly table?: WordTable;
    readonly prefixRules?: readonly SyntaxRule[];
    readonly wordTrans?: readonly SyntaxWordTrans[];
  }): ModeBuilder {
    return this.expect(
      opts?.name ?? "typeExpect",
      ...(opts?.prefixRules ?? []),
      ident({
        start: opts?.start,
        cont: opts?.cont,
        table: opts?.table,
        wordTrans: opts?.wordTrans,
        fallback: "type",
        trans: trans.pop(),
      }),
    );
  }

  buildModes(): readonly SyntaxModeDef[] {
    return this._modes.map((m) => m.toDef());
  }
}

/** Defines a declarative language grammar with typed mode handles. */
export function defineLang(
  meta: SyntaxLangMeta,
  build: (g: GrammarBuilder) => void,
): SyntaxLang {
  const g = new GrammarBuilder();
  build(g);
  return {
    ...meta,
    modes: g.buildModes(),
  };
}

/** Defines a derived language sharing bytecode with `baseLang` from a different `entryMode`. */
export function defineDerivedLang(
  meta: SyntaxLangMeta & { readonly baseLang: string; readonly entryMode: string },
): SyntaxLang {
  return {
    ...meta,
    modes: [],
  };
}

export const CODE_PUNCT = [
  "{",
  "}",
  "(",
  ")",
  "[",
  "]",
  ",",
  ";",
  ":",
] as const;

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

// --- Core rule constructors ---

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

export interface SyntaxKindTrans {
  readonly kind: TokenKey;
  readonly trans: Trans;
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

/** Default word table highlighted inside comments (`TODO`/`FIXME`/`BUG`/`XXX`/`HACK`). */
export const COMMENT_TODO_WORDS = words({ err: "TODO FIXME BUG XXX HACK" });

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

// --- Common high-level declarative rule helpers ---

/** Matches `prefix` followed by a single UTF-8 code point (e.g. `\.`, `\$`). */
export function nextRune(
  prefix: string,
  emit: TokenKey = "esc",
  opts?: SyntaxRuleCommon,
): SyntaxRule {
  const body = p.seq(prefix, p.anyUtf8());
  return rule(emit !== "plain" ? body.emit(emit) : body, opts);
}

/** Matches a balanced delimiter span (`${...}`, `#[...]`, etc.) as a single token. */
export function balancedRule(
  open: string,
  close: string,
  emit: TokenKey,
  opts?: SyntaxRuleCommon & { readonly skip?: Pattern },
): SyntaxRule {
  const body = p.seq(
    open,
    p.balanced(open[open.length - 1]!, close, opts?.skip ? { skip: opts.skip } : undefined),
  );
  return rule(emit !== "plain" ? body.emit(emit) : body, opts);
}

/** Matches a single-character literal (`'x'`, `'\n'`, `b'x'`) without consuming lifetimes or primes. */
export function charLiteral(
  opts?: SyntaxRuleCommon & { readonly prefix?: string },
): SyntaxRule {
  const open = `${opts?.prefix ?? ""}'`;
  return rule(
    p.choice(
      p.seq(p.lit(open).emit("str"), p.look("\\"), p.escape().emit("esc"), p.lit("'").emit("str")),
      p.seq(open, p.notLook(p.char(cs.of("'\n\\"))), p.anyUtf8(), "'").emit("str"),
    ),
    opts,
  );
}

/** Matches a prefix-to-EOL span (quotes, diff lines, Zig multiline strings, etc.). */
export function lineSpan(
  open: string,
  emit: TokenKey,
  opts?: SyntaxRuleCommon,
): SyntaxRule {
  return rule(p.seq(open, p.span(cs.not("\n"))).emit(emit), opts);
}

/** Matches an inline `/regex/flags` literal embedding the `regex` grammar. */
export function regexLiteral(
  flags: string,
  opts?: SyntaxRuleCommon & { readonly allowDoubleSlash?: boolean },
): SyntaxRule {
  const body = p.repeat(
    p.choice(
      p.span(cs.not("/[\\\n"), { min: 1 }),
      p.seq("\\", p.char(cs.not("\n"))),
      p.seq(
        "[",
        p.repeat(
          p.choice(
            p.span(cs.not("]\\\n"), { min: 1 }),
            p.seq("\\", p.char(cs.not("\n"))),
          ),
        ),
        "]",
      ),
    ),
  );
  return rule(
    p.seq(
      p.lit("/").emit("punct"),
      opts?.allowDoubleSlash ? p.notLook("*") : p.notLook(p.char(cs.of("/*"))),
      body.embed("regex", "str"),
      p.lit("/").emit("punct"),
      ...(flags ? [p.span(cs.of(flags)).emit("kwd")] : []),
    ),
    opts,
  );
}

export interface SigilOpts extends SyntaxRuleCommon {
  readonly start?: CharSet;
  readonly cont?: CharSet;
  readonly stop?: CharSet;
  readonly close?: string;
  readonly requireBody?: boolean;
  readonly emit?: TokenKey;
  readonly table?: WordTable;
}

/** Matches a sigil-prefixed identifier or span (`@attr`, `$var`, `#id`, `&anchor`, etc.). */
export function sigil(prefix: string, opts?: SigilOpts): SyntaxRule {
  const emit = opts?.emit ?? "plain";

  let body: Pattern;
  if (opts?.stop) {
    body = p.span(opts.stop.invert(), { min: opts.requireBody ? 1 : 0 });
  } else if (opts?.start) {
    const cont = opts.cont ?? opts.start;
    body = p.seq(p.char(opts.start), p.span(cont));
  } else {
    const cont = opts?.cont ?? cs.identCont;
    body = p.span(cont, { min: opts?.requireBody ? 1 : 0 });
  }

  const close = opts?.close ? [p.lit(opts.close)] : [];

  if (opts?.table) {
    return rule(
      p.classifySpan(
        (key) => p.seq(prefix, key(body), ...close),
        opts.table,
        emit,
      ),
      opts,
    );
  }

  const full = p.seq(prefix, body, ...close);
  return rule(emit !== "plain" ? full.emit(emit) : full, opts);
}

/** Matches a sigil followed by a standard identifier (`@foo`, `$bar`). */
export function sigilIdent(prefix: string, opts?: Omit<SigilOpts, "start">): SyntaxRule {
  return sigil(prefix, { start: cs.identStart, cont: cs.identCont, ...opts });
}

/** Matches a sigil followed by a hyphenated identifier (`@foo-bar`, `#let-x`). */
export function sigilHyphen(prefix: string, opts?: Omit<SigilOpts, "start">): SyntaxRule {
  return sigil(prefix, { start: cs.identStart, cont: cs.hyphenIdent, ...opts });
}

/** Matches a balanced delimiter (`{...}`, `$(...)`) whose inner content is tokenized by an embedded grammar. */
export function delimEmbed(opts: {
  readonly open: string;
  readonly close: string;
  readonly direct?: string;
  readonly lookup?: string;
  readonly skip?: Pattern;
  readonly stop?: CharSet;
  readonly trans?: Trans;
}): SyntaxRule {
  const openByte = opts.open[opts.open.length - 1]!;
  return rule(
    p.seq(
      p.lit(opts.open).emit("punct"),
      p.balanced(openByte, opts.close, {
        skip: opts.skip ?? BALANCED_QUOTES,
        stop: opts.stop,
        body: opts.direct
          ? { embed: opts.direct }
          : { embedLookup: opts.lookup! },
        closeKind: "punct",
      }),
    ),
    opts.trans ? { trans: opts.trans } : undefined,
  );
}

/** Matches hexadecimal, binary, decimal, and floating-point literals with a custom digit separator (e.g. C23/C++14 `'`). */
export function sepNumber(opts: {
  readonly sep: string;
  readonly suffix?: string;
}): SyntaxRule {
  const digits = (set: CharSet) =>
    p.seq(p.char(set), p.repeat(p.choice(p.char(set), p.seq(opts.sep, p.char(set)))));
  return rule(
    p
      .seq(
        p.choice(
          p.seq(
            p.litFold("0x"),
            p.choice(
              p.seq(digits(cs.hex), p.opt(p.seq(".", p.opt(digits(cs.hex))))),
              p.seq(".", digits(cs.hex)),
            ),
          ),
          p.seq(p.litFold("0b"), digits(cs.of("01"))),
          p.seq(digits(cs.digit), p.opt(p.seq(".", digits(cs.digit)))),
        ),
        p.opt(p.seq(p.char(cs.of("eEpP")), p.opt(p.char(cs.of("+-"))), digits(cs.digit))),
        ...(opts.suffix ? [p.span(cs.of(opts.suffix))] : []),
      )
      .emit("num"),
  );
}

/** Matches hexadecimal floating-point literals (`0x1p-2`, `0x1.8p+3`, `0x.8p-1`). */
export function hexFloat(opts?: {
  readonly sep?: string;
  readonly suffix?: string;
}): SyntaxRule {
  const hex = opts?.sep ? cs.hex.union(opts.sep) : cs.hex;
  const dec = opts?.sep ? cs.digit.union(opts.sep) : cs.digit;
  return rule(
    p
      .seq(
        p.litFold("0x"),
        p.choice(
          p.seq(p.span(hex, { min: 1 }), p.opt(p.seq(".", p.span(hex)))),
          p.seq(".", p.span(hex, { min: 1 })),
        ),
        p.char(cs.of("pP")),
        p.opt(p.char(cs.of("+-"))),
        p.span(dec, { min: 1 }),
        ...(opts?.suffix ? [p.span(cs.of(opts.suffix))] : []),
      )
      .emit("num"),
  );
}

/** Matches a bareword (maximal run of bytes outside `stop`), with optional number/table/call checks. */
export function barewordRule(
  stop: CharSet,
  opts?: SyntaxRuleCommon & {
    readonly table?: WordTable;
    readonly fallback?: TokenKey;
    readonly strictNum?: boolean;
    readonly callParen?: boolean;
  },
): SyntaxRule {
  if (!opts?.strictNum) {
    const wordSet = stop.invert();
    return ident({
      start: wordSet,
      cont: wordSet,
      table: opts?.table,
      callParen: opts?.callParen,
      fallback: opts?.fallback,
      atLineStart: opts?.atLineStart,
      prevIn: opts?.prevIn,
      prevNot: opts?.prevNot,
      trans: opts?.trans,
    });
  }
  const fb = opts.fallback ?? "plain";
  const run = p.span(stop.invert(), { min: 1 });
  const wordEnd = p.look(p.choice(p.atLimit(), p.char(stop)));
  const alts: Pattern[] = [p.seq(STRICT_NUM, wordEnd).emit("num")];
  if (opts.table) {
    if (opts.callParen) {
      alts.push(
        run.classify(opts.table, "plain", { requireHit: true }),
        p.seq(run.emit("func"), p.look(p.seq(p.span(cs.ws), "("))),
        run,
      );
    } else {
      alts.push(run.classify(opts.table, fb));
    }
  } else {
    alts.push(fb !== "plain" ? run.emit(fb) : run);
  }
  return rule(p.choice(...alts), opts);
}
