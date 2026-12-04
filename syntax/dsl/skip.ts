import { cs } from "./charset.ts";
import { p, type PatInput, type Pattern, type PatternLike, toPattern } from "./pattern.ts";

export interface QuoteSkipOpts {
  readonly multiline?: boolean;
  readonly raw?: boolean;
}

export interface CommentSkipSpec {
  readonly line?: string | readonly string[];
  readonly block?: readonly [string, string];
}

function quotedSkipPat(quote: string, opts?: QuoteSkipOpts): Pattern {
  const multiline = opts?.multiline ?? false;
  if (opts?.raw) {
    return p.seq(quote, p.span(cs.not(multiline ? quote : `${quote}\n`)), p.opt(quote));
  }
  const stop = multiline ? `${quote}\\` : `${quote}\\\n`;
  const esc = multiline ? p.anyUtf8() : p.seq(p.notLook("\n"), p.anyUtf8());
  return p.seq(
    quote,
    p.repeat(p.choice(p.seq("\\", esc), p.span(cs.not(stop), { min: 1 }))),
    p.opt(quote),
  );
}

function lineCommentSkipPat(prefix: string): Pattern {
  return p.seq(prefix, p.span(cs.not("\n")));
}

function blockCommentSkipPat(open: string, close: string): Pattern {
  return p.seq(open, p.until(close, { consumeClose: true }));
}

/** Immutable fluent builder for skip patterns inside `p.balanced` and trivia helpers. */
export class SkipBuilder implements PatternLike {
  private readonly _parts: readonly Pattern[];

  constructor(parts: readonly Pattern[] = []) {
    this._parts = parts;
  }

  /** Skips a quoted literal (`"..."`, `'...'`, or `` `...` ``). */
  quote(quote: string, opts?: QuoteSkipOpts): SkipBuilder {
    return new SkipBuilder([...this._parts, quotedSkipPat(quote, opts)]);
  }

  /** Skips one or more line comments (`prefix` through EOL). */
  lineComment(prefixes: string | readonly string[]): SkipBuilder {
    const list = typeof prefixes === "string" ? [prefixes] : prefixes;
    return new SkipBuilder([...this._parts, ...list.map(lineCommentSkipPat)]);
  }

  /** Skips a block comment (`open` through `close`). */
  blockComment(open: string, close: string): SkipBuilder {
    return new SkipBuilder([...this._parts, blockCommentSkipPat(open, close)]);
  }

  /** Skips comments matching a `{ line?, block? }` spec. */
  comments(spec?: CommentSkipSpec): SkipBuilder {
    if (!spec) return this;
    let next: SkipBuilder = this;
    if (spec.line) next = next.lineComment(spec.line);
    if (spec.block) next = next.blockComment(spec.block[0], spec.block[1]);
    return next;
  }

  /** Appends one or more arbitrary patterns to skip. */
  pat(...items: readonly PatInput[]): SkipBuilder {
    return new SkipBuilder([...this._parts, ...items.map(toPattern)]);
  }

  /** Compiles all configured skip entries into a single `Pattern`. */
  toPattern(): Pattern {
    if (this._parts.length === 0) {
      throw new Error("skip() requires at least one entry");
    }
    return p.choice(...this._parts);
  }
}

/** Creates an empty immutable skip-pattern builder. */
export function skip(): SkipBuilder {
  return new SkipBuilder();
}
