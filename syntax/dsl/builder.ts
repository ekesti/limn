import type { TokenKey } from "../../tools/compiler/ir.ts";
import type { CharSet } from "./charset.ts";
import { sigilIdent } from "./helpers.ts";
import { p } from "./pattern.ts";
import {
  ident,
  type IdentOpts,
  lit,
  type ModeRef,
  type ModeTarget,
  rule,
  type SyntaxLang,
  type SyntaxLangMeta,
  type SyntaxModeDef,
  type SyntaxRule,
  type SyntaxWordTrans,
  type Trans,
  trans,
} from "./rules.ts";
import type { WordTable } from "./words.ts";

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
