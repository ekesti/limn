import type { TokenKey } from "../schema.ts";
import { type CharSet, cs } from "./charset.ts";
import { type BodyAction, p, type PatInput, type Pattern, STRICT_NUM } from "./pattern.ts";
import type { BackslashEscapeSpec } from "./escape.ts";
import {
  ident,
  rule,
  type SyntaxRule,
  type SyntaxRuleCommon,
  type Trans,
} from "./rules.ts";
import { skip } from "./skip.ts";
import type { WordTable } from "./words.ts";

const DEFAULT_BALANCED_SKIP = skip()
  .quote('"')
  .quote("'")
  .quote("`", { multiline: true, raw: true });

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
  opts?: SyntaxRuleCommon & { readonly skip?: PatInput },
): SyntaxRule {
  const body = p.seq(
    open,
    p.balanced(open[open.length - 1]!, close, opts?.skip ? { skip: opts.skip } : undefined),
  );
  return rule(emit !== "plain" ? body.emit(emit) : body, opts);
}

/** Matches a single-character literal (`'x'`, `'\n'`, `b'x'`) without consuming lifetimes or primes. */
export function charLiteral(
  opts?: SyntaxRuleCommon & {
    readonly prefix?: string;
    readonly escape?: BackslashEscapeSpec;
  },
): SyntaxRule {
  const open = `${opts?.prefix ?? ""}'`;
  return rule(
    p.choice(
      p.seq(
        p.lit(open).emit("str"),
        p.look("\\"),
        p.escape(opts?.escape).emit("esc"),
        p.lit("'").emit("str"),
      ),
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
  opts?: SyntaxRuleCommon & {
    readonly allowDoubleSlash?: boolean;
    readonly prefix?: string;
    readonly interpBraces?: boolean;
  },
): SyntaxRule {
  const rbInterpSkip = skip().quote('"').quote("'");
  const body = p.repeat(
    p.choice(
      ...(opts?.interpBraces
        ? [
            p.seq("#{", p.balanced("{", "}", { skip: rbInterpSkip, requireClose: true })),
            p.span(cs.not("/[\\\n#"), { min: 1 }),
            p.seq("#", p.notLook("{")),
          ]
        : [p.span(cs.not("/[\\\n"), { min: 1 })]),
      p.seq("\\", p.char(cs.not("\n"))),
      p.seq(
        "[",
        p.repeat(
          p.choice(
            p.seq("[:", p.span(cs.alpha, { min: 1 }), ":]"),
            p.span(cs.not("]\\\n["), { min: 1 }),
            p.seq("\\", p.char(cs.not("\n"))),
            p.lit("["),
          ),
        ),
        "]",
      ),
    ),
  );
  return rule(
    p.seq(
      p.lit(`${opts?.prefix ?? ""}/`).emit("punct"),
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

/** Matches a balanced delimiter (`{...}`, `$(...)`) whose inner content is tokenized by an embedded grammar or mode. */
export function delimEmbed(opts: {
  readonly open: string;
  readonly close: string;
  readonly body: BodyAction;
  readonly skip?: PatInput;
  readonly stop?: CharSet;
  readonly trans?: Trans;
}): SyntaxRule {
  const openByte = opts.open[opts.open.length - 1]!;
  return rule(
    p.seq(
      p.lit(opts.open).emit("punct"),
      p.balanced(openByte, opts.close, {
        skip: opts.skip ?? DEFAULT_BALANCED_SKIP,
        stop: opts.stop,
        body: opts.body,
        closeKind: "punct",
      }),
    ),
    opts.trans ? { trans: opts.trans } : undefined,
  );
}

/** Builds a pattern for hex, binary, decimal, and float literals with a custom digit separator (e.g. C23/C++14 `'`). */
export function sepNumberPat(opts: {
  readonly sep: string;
  readonly suffix?: string;
}): Pattern {
  const digits = (set: CharSet) =>
    p.seq(p.char(set), p.repeat(p.choice(p.char(set), p.seq(opts.sep, p.char(set)))));
  return p.seq(
    p.choice(
      p.seq(
        p.litFold("0x"),
        p.choice(
          p.seq(digits(cs.hex), p.opt(p.seq(".", p.opt(digits(cs.hex))))),
          p.seq(".", digits(cs.hex)),
        ),
      ),
      p.seq(p.litFold("0b"), digits(cs.of("01"))),
      p.seq(
        digits(cs.digit),
        p.opt(
          p.choice(
            p.seq(".", digits(cs.digit)),
            p.seq(
              ".",
              p.look(p.seq(p.char(cs.of("eE")), p.opt(p.char(cs.of("+-"))), p.char(cs.digit))),
            ),
          ),
        ),
      ),
    ),
    p.opt(p.seq(p.char(cs.of("eEpP")), p.opt(p.char(cs.of("+-"))), digits(cs.digit))),
    ...(opts.suffix ? [p.span(cs.of(opts.suffix))] : []),
  );
}

/** Matches hexadecimal, binary, decimal, and floating-point literals with a custom digit separator (e.g. C23/C++14 `'`). */
export function sepNumber(opts: {
  readonly sep: string;
  readonly suffix?: string;
}): SyntaxRule {
  return rule(sepNumberPat(opts).emit("num"));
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
