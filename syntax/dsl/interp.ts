import type { GrammarBuilder } from "./builder.ts";
import { p } from "./pattern.ts";
import { lit, rule } from "./rules.ts";

export type ExprInterpOpen = "${" | "$(" | "#{" | "\\(";
export type DollarInterpOpen = "${" | "$(";

/** Declarative string interpolation specification consumed by `codeLang`. */
export interface InterpSpec {
  readonly open: "${" | "$(" | "#{" | "\\(" | "{" | "{{";
  readonly pairOpen: "{" | "(";
  readonly pairClose: "}" | ")";
  readonly outerClose: "}" | "}}" | ")";
  readonly bareDollar?: boolean;
  readonly formatSpec?: "plain" | "nested";
}

function exprSpec(open: ExprInterpOpen, bareDollar?: boolean): InterpSpec {
  const paren = open === "\\(" || open === "$(";
  return {
    open,
    pairOpen: paren ? "(" : "{",
    pairClose: paren ? ")" : "}",
    outerClose: paren ? ")" : "}",
    bareDollar,
  };
}

/** Orthogonal string interpolation constructors (`interp.expr`, `interp.dollar`, `interp.format`). */
export const interp = {
  /** Delimited expression interpolation (`${...}`, `$(...)`, `#{...}`, `\(...\)`). */
  expr: (open: ExprInterpOpen): InterpSpec => exprSpec(open),

  /** Dollar-sigil interpolation (`${...}` or `$(...)`) plus bare `$ident`. */
  dollar: (open: DollarInterpOpen = "${"): InterpSpec => exprSpec(open, true),

  /** Format-string brace interpolation (`{expr:spec}` or `{{expr:spec}}`). */
  format: (opts?: { readonly braces?: 1 | 2; readonly nestedSpec?: boolean }): InterpSpec => {
    const doubled = opts?.braces === 2;
    return {
      open: doubled ? "{{" : "{",
      pairOpen: "{",
      pairClose: "}",
      outerClose: doubled ? "}}" : "}",
      formatSpec: opts?.nestedSpec ? "nested" : "plain",
    };
  },
} as const;

/** Deduplication key for the expression mode(s) needed by an `InterpSpec`. */
export function interpExprKey(spec: InterpSpec): string {
  return `${spec.pairOpen}|${spec.pairClose}|${spec.outerClose}|${spec.formatSpec ?? ""}`;
}

/** Creates an interpolation expression delimiter pair with optional `:format_spec` mode. */
export function interpExprPair(
  g: GrammarBuilder,
  spec: InterpSpec,
  names?: { readonly outer: string; readonly nested: string; readonly fmt: string },
) {
  const outerName = names?.outer ?? "interpExpr";
  const fmt = spec.formatSpec
    ? g.mode(names?.fmt ?? `${outerName}Fmt`).defaultKind("esc").onNewline(g.pop())
    : undefined;
  const pair = g.delimPair({
    name: outerName,
    nestedName: names?.nested ?? "interpNested",
    open: spec.pairOpen,
    close: spec.pairClose,
    outerClose: spec.outerClose,
    outerCloseKind: "kwd",
    innerPairs: fmt
      ? [
          ["(", ")"],
          ["[", "]"],
        ]
      : undefined,
    outerExtra: fmt
      ? [
          lit("::", "punct"),
          rule(p.seq(":", p.notLook("=")).emit("punct"), {
            trans: g.to(fmt),
          }),
        ]
      : undefined,
  });
  fmt?.rules(
    lit(spec.outerClose, "kwd", { trans: g.pop() }),
    ...(spec.formatSpec === "nested"
      ? [lit(spec.pairOpen, "kwd", { trans: g.push(pair.outer) })]
      : []),
  );
  return pair;
}
