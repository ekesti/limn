import type { TokenKey } from "../../tools/compiler/ir.ts";
import type { CharSet } from "./charset.ts";
import { sigilIdent } from "./helpers.ts";
import { p } from "./pattern.ts";
import type { EscapeSpec } from "./escape.ts";
import {
  escapeRule,
  ident,
  type IdentOpts,
  lit,
  type ModeRef,
  type ModeTarget,
  rule,
  type RuleInput,
  type SyntaxLang,
  type SyntaxLangMeta,
  type SyntaxModeDef,
  type SyntaxRule,
  toRule,
  type Trans,
  trans,
} from "./rules.ts";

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

  rules(...items: readonly RuleInput[]): this {
    for (const item of items) this._rules.push(toRule(item));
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
  expect(name: string, ...items: readonly RuleInput[]): ModeBuilder {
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
      readonly escape?: EscapeSpec;
      readonly popFallback?: ModeTarget;
      readonly extraRules?: readonly SyntaxRule[];
    },
  ): ModeBuilder {
    const items: SyntaxRule[] = [];
    const escRule = opts.escape ? escapeRule(opts.escape, opts.close) : undefined;
    if (opts.escape?.k === "doubled" && escRule) items.push(escRule);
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
    if (opts.escape && opts.escape.k !== "doubled" && escRule) items.push(escRule);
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

  /** Declares a one-shot identifier expect mode (`typeExpect`, `funcExpect`, `varExpect`, etc.). */
  expectIdent(
    name: string,
    opts: IdentOpts & {
      readonly prefixRules?: readonly SyntaxRule[];
    },
  ): ModeBuilder {
    const { prefixRules, ...identOpts } = opts;
    return this.expect(
      name,
      ...(prefixRules ?? []),
      ident({ trans: trans.pop(), ...identOpts }),
    );
  }

  /**
   * Declares a paired outer + nested delimiter mode (`{...}`, `(...)`, `[...]`, `{{...}}`, `((...))`).
   * Call `wire(body)` once the inner body rules are ready, or pass `outerPrefix`/`nestedPrefix` to `inheritRoot`.
   */
  delimPair(opts: {
    readonly name: string;
    readonly nestedName?: string;
    readonly open: string;
    readonly close: string;
    readonly outerClose?: string;
    readonly outerCloseKind?: TokenKey;
    readonly closeKind?: TokenKey;
    readonly innerPairs?: readonly (readonly [string, string])[];
    readonly outerExtra?: readonly SyntaxRule[];
  }): {
    readonly outer: ModeBuilder;
    readonly nested: ModeBuilder;
    readonly outerPrefix: readonly SyntaxRule[];
    readonly nestedPrefix: readonly SyntaxRule[];
    wire(body: readonly SyntaxRule[] | ((mode: ModeRef) => readonly SyntaxRule[])): void;
  } {
    const outer = this.mode(opts.name).skipSpaces();
    const nested = this.mode(opts.nestedName ?? `${opts.name}Nested`).skipSpaces();
    const closeKind = opts.closeKind ?? "punct";
    const outerCloseKind = opts.outerCloseKind ?? closeKind;
    const opens = opts.innerPairs?.length
      ? [opts.open, ...opts.innerPairs.map(([o]) => o)]
      : opts.open;
    const nestedCloses = opts.innerPairs?.length
      ? [opts.close, ...opts.innerPairs.map(([, c]) => c)]
      : opts.close;
    const openRule = lit(opens, "punct", { trans: trans.push(nested) });
    const closeRule = lit(nestedCloses, closeKind, { trans: trans.pop() });
    const outerCloseRules: readonly SyntaxRule[] =
      opts.outerClose && opts.outerClose !== opts.close
        ? [lit(opts.outerClose, outerCloseKind, { trans: trans.pop() }), lit(opts.close, closeKind, { trans: trans.pop() })]
        : [lit(opts.close, outerCloseKind, { trans: trans.pop() })];
    const outerPrefix: readonly SyntaxRule[] = [
      openRule,
      ...outerCloseRules,
      ...(opts.outerExtra ?? []),
    ];
    const nestedPrefix: readonly SyntaxRule[] = [openRule, closeRule];
    return {
      outer,
      nested,
      outerPrefix,
      nestedPrefix,
      wire(body) {
        const outerBody = typeof body === "function" ? body(outer) : body;
        const nestedBody = typeof body === "function" ? body(nested) : body;
        outer.rules(...outerPrefix, ...outerBody);
        nested.rules(...nestedPrefix, ...nestedBody);
      },
    };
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
