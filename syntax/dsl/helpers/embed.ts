import {
  patRule,
  type RuleDef,
  type TransSpec,
} from "../../../tools/compiler/ir.ts";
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
      pat.token(pat.lit(opts.open), "punct"),
      pat.mark("bodyStart"),
      pat.balanced(openByte, opts.close, {
        innerEnd: "bodyEnd",
        outerEnd: "closeEnd",
        quotes: opts.quotes ?? true,
      }),
      opts.direct
        ? pat.embedDirect("bodyStart", "bodyEnd", opts.direct)
        : pat.embedLookup("bodyStart", "bodyEnd", opts.lookup!),
      pat.emit("bodyEnd", "closeEnd", "punct"),
    ),
    opts.trans ? { trans: opts.trans } : undefined,
  );
}
