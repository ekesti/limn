import { patRule, type RuleDef, type TransSpec } from "../../../tools/compiler/ir.ts";
import { pat } from "../pat.ts";

/** Builds a balanced delimiter rule (`{...}`, `$(...)`) whose inner slice is tokenized by an embedded grammar. */
export function delimEmbed(opts: {
  readonly open: string;
  readonly close: string;
  readonly direct?: string;
  readonly lookup?: string;
  readonly quotes?: boolean;
  readonly trans?: TransSpec;
}): RuleDef {
  const openByte = opts.open[opts.open.length - 1]!;
  return patRule(
    { firstBytes: opts.open[0]! },
    pat.seq(
      pat.mark(0),
      pat.lit(opts.open),
      pat.mark(1),
      pat.balanced(openByte, opts.close, 2, 3, { quotes: opts.quotes ?? true }),
      pat.emit(0, 1, "punct"),
      opts.direct
        ? pat.embedDirect(1, 2, opts.direct)
        : pat.embedLookup(1, 2, opts.lookup!),
      pat.emit(2, 3, "punct"),
    ),
    opts.trans ? { trans: opts.trans } : undefined,
  );
}
