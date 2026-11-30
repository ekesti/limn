import { lit, type ModeDef, type RuleDef, tr } from "../../../tools/compiler/ir.ts";
import { escapeRule, prefixIdent } from "../rules.ts";

export interface InterpStringModeOpts {
  readonly name: string;
  readonly close: string;
  readonly multiline?: boolean;
  readonly exprOpener?: string;
  readonly exprMode?: string;
  readonly escLits?: readonly string[];
  readonly bareDollarIdent?: boolean;
  readonly backslashEscapes?: boolean;
  readonly popFallback?: string;
  readonly extraRules?: readonly RuleDef[];
}

/** Builds a string mode with optional escape sequences, escaped delimiters, and nested interpolation expressions. */
export function interpStringMode(opts: InterpStringModeOpts): ModeDef {
  const rules: RuleDef[] = [];
  if (opts.escLits?.length) {
    rules.push(lit(opts.escLits, "esc"));
  }
  rules.push(lit([opts.close], "str", tr.pop(opts.popFallback)));
  if (opts.exprOpener) {
    rules.push(lit([opts.exprOpener], "kwd", tr.push(opts.exprMode ?? "interpExpr")));
  }
  if (opts.bareDollarIdent) {
    rules.push(prefixIdent("$", { emit: "var" }));
  }
  if (opts.backslashEscapes) {
    rules.push(escapeRule("\\", "esc"));
  }
  if (opts.extraRules?.length) {
    rules.push(...opts.extraRules);
  }
  return {
    name: opts.name,
    defaultKind: "str",
    newlineTrans: opts.multiline ? tr.stay() : tr.pop(opts.popFallback),
    rules,
  };
}
