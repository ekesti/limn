import type { PatAssertKind, TokenKey } from "../../tools/compiler/ir.ts";
import type { BackslashEscapeSpec } from "./escape.ts";
import { type CharSet, cs } from "./charset.ts";
import type { ModeTarget } from "./rules.ts";
import type { WordTable } from "./words.ts";

export type PatInput = Pattern | string;

export type BodyAction =
  | { readonly emit: TokenKey; readonly trimRight?: boolean }
  | { readonly embed: string; readonly fallback?: TokenKey }
  | { readonly embedMode: ModeTarget; readonly fallback?: TokenKey }
  | { readonly embedLookup: string };

export interface SpanOpts {
  readonly min?: number;
  readonly max?: number;
}

export interface EmitOpts {
  readonly trimRight?: boolean;
}

export interface ClassifyOpts {
  readonly trimRight?: boolean;
  readonly requireHit?: boolean;
}

export interface BalancedOpts {
  readonly skip?: PatInput;
  readonly requireClose?: boolean;
  readonly stop?: CharSet;
  readonly body?: BodyAction;
  readonly closeKind?: TokenKey;
}

export interface UntilOpts {
  readonly fold?: boolean;
  readonly afterIn?: CharSet;
  readonly consumeClose?: boolean;
  readonly body?: BodyAction;
}

export interface DelimitedOpts {
  readonly open?: PatInput;
  readonly capture: PatInput;
  readonly openAfter?: PatInput;
  readonly closePre: string;
  readonly closePost?: string;
}

export interface FencedOpts {
  readonly indent?: PatInput;
  readonly fence: PatInput;
  readonly afterFence?: PatInput;
  readonly info: (lang: (pat: PatInput) => Pattern) => PatInput;
  readonly infoKind?: TokenKey;
  readonly newline?: PatInput;
  readonly maxLead: number;
  readonly fenceKind: TokenKey;
  readonly trailingNewline?: boolean;
}

export interface InlineDelimOpts {
  readonly delim: PatInput;
  readonly emit: TokenKey;
}

export type HeredocStrip = "space" | "tab" | "ws";

export interface HeredocOpts {
  readonly open: string;
  readonly openKind: TokenKey;
  readonly space?: PatInput;
  readonly delim: (capture: (pat: PatInput) => Pattern) => PatInput;
  readonly delimKind: TokenKey;
  readonly restOfLine?: PatInput;
  readonly strip?: HeredocStrip;
  readonly allowTrail?: boolean;
  readonly bodyKind: TokenKey;
  readonly bodyEmbed?: string;
  readonly bodyMode?: ModeTarget;
  readonly closeKind?: TokenKey;
}

export interface IndentBlockOpts {
  readonly header: (indentDigit: (pat: PatInput) => Pattern) => PatInput;
  readonly prefixByte?: string;
  readonly emit: TokenKey;
}

/** Frontend declarative pattern AST (zero manual mark slots, zero integer table indices). */
export type PatternAST =
  | { readonly k: "empty" }
  | { readonly k: "lit"; readonly s: string; readonly fold?: boolean }
  | { readonly k: "char"; readonly set: CharSet }
  | { readonly k: "span"; readonly set: CharSet; readonly min: number; readonly max: number }
  | { readonly k: "anyUtf8" }
  | { readonly k: "assert"; readonly kind: PatAssertKind }
  | { readonly k: "stdNum" }
  | { readonly k: "escape"; readonly flags: number }
  | { readonly k: "seq"; readonly items: readonly Pattern[] }
  | { readonly k: "choice"; readonly alts: readonly Pattern[] }
  | { readonly k: "opt"; readonly item: Pattern }
  | { readonly k: "repeat"; readonly item: Pattern; readonly min: number }
  | { readonly k: "look"; readonly item: Pattern; readonly neg: boolean }
  | { readonly k: "limit"; readonly maxBytes: number; readonly inner: Pattern }
  | {
      readonly k: "emit";
      readonly inner: Pattern;
      readonly kind: TokenKey;
      readonly trimRight?: boolean;
    }
  | {
      readonly k: "classify";
      readonly inner: Pattern;
      readonly table: WordTable;
      readonly fallback: TokenKey;
      readonly trimRight?: boolean;
      readonly requireHit?: boolean;
    }
  | {
      readonly k: "classifySpan";
      readonly tag: string;
      readonly inner: Pattern;
      readonly table: WordTable;
      readonly fallback: TokenKey;
      readonly trimRight?: boolean;
      readonly requireHit?: boolean;
    }
  | { readonly k: "captureTag"; readonly tag: string; readonly inner: Pattern }
  | {
      readonly k: "embed";
      readonly inner: Pattern;
      readonly direct?: string;
      readonly selfMode?: ModeTarget;
      readonly fallback?: TokenKey;
      readonly lookup?: string;
    }
  | {
      readonly k: "balanced";
      readonly open: string;
      readonly close: string;
      readonly skip?: Pattern;
      readonly requireClose?: boolean;
      readonly stop?: CharSet;
      readonly body?: BodyAction;
      readonly closeKind?: TokenKey;
    }
  | {
      readonly k: "until";
      readonly close: string;
      readonly fold?: boolean;
      readonly afterIn?: CharSet;
      readonly consumeClose?: boolean;
      readonly body?: BodyAction;
    }
  | {
      readonly k: "delimited";
      readonly open?: Pattern;
      readonly capture: Pattern;
      readonly openAfter?: Pattern;
      readonly closePre: string;
      readonly closePost: string;
    }
  | {
      readonly k: "fenced";
      readonly langTag: string;
      readonly indent?: Pattern;
      readonly fence: Pattern;
      readonly afterFence?: Pattern;
      readonly info: Pattern;
      readonly infoKind?: TokenKey;
      readonly newline: Pattern;
      readonly maxLead: number;
      readonly fenceKind: TokenKey;
      readonly trailingNewline: boolean;
    }
  | { readonly k: "inlineDelim"; readonly delim: Pattern; readonly emit: TokenKey }
  | {
      readonly k: "heredoc";
      readonly delimTag: string;
      readonly open: string;
      readonly openKind: TokenKey;
      readonly space: Pattern;
      readonly delim: Pattern;
      readonly delimKind: TokenKey;
      readonly restOfLine?: Pattern;
      readonly strip?: HeredocStrip;
      readonly allowTrail?: boolean;
      readonly bodyKind: TokenKey;
      readonly bodyEmbed?: string;
      readonly bodyMode?: ModeTarget;
      readonly closeKind: TokenKey;
    }
  | {
      readonly k: "indentBlock";
      readonly indentTag: string;
      readonly header: Pattern;
      readonly prefixByte: string;
      readonly emit: TokenKey;
    };

let nextTagId = 0;
function freshTag(prefix: string): string {
  nextTagId++;
  return `${prefix}_${nextTagId}`;
}

/** Composable declarative pattern value with fluent semantic decorators. */
export class Pattern {
  readonly ast: PatternAST;

  constructor(ast: PatternAST) {
    this.ast = ast;
  }

  /** Emits the matched span as `kind`. */
  emit(kind: TokenKey, opts?: EmitOpts): Pattern {
    return new Pattern({
      k: "emit",
      inner: this,
      kind,
      trimRight: opts?.trimRight,
    });
  }

  /** Classifies the matched span via `table`, falling back to `fallback`. */
  classify(table: WordTable, fallback: TokenKey, opts?: ClassifyOpts): Pattern {
    return new Pattern({
      k: "classify",
      inner: this,
      table,
      fallback,
      trimRight: opts?.trimRight,
      requireHit: opts?.requireHit,
    });
  }

  /** Embeds the matched span with direct grammar `lang` (statically linked). */
  embed(lang: string, fallback?: TokenKey): Pattern {
    return new Pattern({ k: "embed", inner: this, direct: lang, fallback });
  }

  /** Embeds the matched span using a mode in the current grammar. */
  embedMode(mode: ModeTarget, fallback?: TokenKey): Pattern {
    return new Pattern({ k: "embed", inner: this, selfMode: mode, fallback });
  }

  /** Embeds the matched span with runtime registry lookup `lang`. */
  embedLookup(lang: string): Pattern {
    return new Pattern({ k: "embed", inner: this, lookup: lang });
  }
}

/** Converts a string literal or `Pattern` into a `Pattern`. */
export function toPattern(input: PatInput): Pattern {
  return typeof input === "string"
    ? input.length === 0
      ? EMPTY_PAT
      : new Pattern({ k: "lit", s: input })
    : input;
}

const EMPTY_PAT = new Pattern({ k: "empty" });

/** Tree-structured declarative pattern constructors. */
export const p = {
  empty: (): Pattern => EMPTY_PAT,
  lit: (s: string): Pattern =>
    s.length === 0 ? EMPTY_PAT : new Pattern({ k: "lit", s }),
  litFold: (s: string): Pattern =>
    s.length === 0 ? EMPTY_PAT : new Pattern({ k: "lit", s, fold: true }),
  char: (set: CharSet): Pattern => new Pattern({ k: "char", set }),
  span: (set: CharSet, opts?: SpanOpts): Pattern =>
    new Pattern({ k: "span", set, min: opts?.min ?? 0, max: opts?.max ?? 0 }),
  anyUtf8: (): Pattern => new Pattern({ k: "anyUtf8" }),
  atLimit: (): Pattern => new Pattern({ k: "assert", kind: 0 }),
  atEol: (): Pattern => new Pattern({ k: "assert", kind: 1 }),
  atStart: (): Pattern => new Pattern({ k: "assert", kind: 2 }),
  spaceOrEof: (): Pattern => new Pattern({ k: "assert", kind: 3 }),
  stdNum: (): Pattern => new Pattern({ k: "stdNum" }),
  escape: (spec?: BackslashEscapeSpec): Pattern => new Pattern({ k: "escape", flags: spec?.flags ?? 0 }),

  seq: (...items: readonly PatInput[]): Pattern => {
    const flat: Pattern[] = [];
    for (const raw of items) {
      const node = toPattern(raw);
      if (node.ast.k === "empty") continue;
      if (node.ast.k === "seq") flat.push(...node.ast.items);
      else flat.push(node);
    }
    if (flat.length === 0) return EMPTY_PAT;
    if (flat.length === 1) return flat[0]!;
    return new Pattern({ k: "seq", items: flat });
  },

  choice: (...alts: readonly PatInput[]): Pattern => {
    const list = alts.map(toPattern);
    if (list.length === 0) {
      throw new Error("p.choice requires at least one alternative");
    }
    if (list.length === 1) return list[0]!;
    return new Pattern({ k: "choice", alts: list });
  },

  opt: (item: PatInput): Pattern => new Pattern({ k: "opt", item: toPattern(item) }),

  repeat: (item: PatInput, min = 0): Pattern =>
    new Pattern({ k: "repeat", item: toPattern(item), min }),

  look: (item: PatInput): Pattern =>
    new Pattern({ k: "look", item: toPattern(item), neg: false }),

  notLook: (item: PatInput): Pattern =>
    new Pattern({ k: "look", item: toPattern(item), neg: true }),

  /** Limits matching of `inner` to at most `maxBytes` from the current position. */
  limit: (maxBytes: number, inner: PatInput): Pattern =>
    new Pattern({ k: "limit", maxBytes, inner: toPattern(inner) }),

  /**
   * Emits the full span of `build(key)` by looking up the sub-span wrapped in `key(...)`
   * against `table` (e.g. Rust `'static` or Typst `#let`).
   */
  classifySpan: (
    build: (key: (pat: PatInput) => Pattern) => PatInput,
    table: WordTable,
    fallback: TokenKey,
    opts?: ClassifyOpts,
  ): Pattern => {
    const tag = freshTag("key");
    const key = (pat: PatInput): Pattern =>
      new Pattern({ k: "captureTag", tag, inner: toPattern(pat) });
    return new Pattern({
      k: "classifySpan",
      tag,
      inner: toPattern(build(key)),
      table,
      fallback,
      trimRight: opts?.trimRight,
      requireHit: opts?.requireHit,
    });
  },

  /** Scans balanced `open`..`close` delimiters (assuming opening delimiter was already matched). */
  balanced: (open: string, close: string, opts?: BalancedOpts): Pattern =>
    new Pattern({
      k: "balanced",
      open,
      close,
      skip: opts?.skip !== undefined ? toPattern(opts.skip) : undefined,
      requireClose: opts?.requireClose,
      stop: opts?.stop,
      body: opts?.body,
      closeKind: opts?.closeKind,
    }),

  /** Scans forward until `close` (or limit). */
  until: (close: string, opts?: UntilOpts): Pattern =>
    new Pattern({
      k: "until",
      close,
      fold: opts?.fold,
      afterIn: opts?.afterIn,
      consumeClose: opts?.consumeClose,
      body: opts?.body,
    }),

  /** Matches a dynamically delimited span like Lua `--[=[...]=]`, Rust `r#"..."#`, C++ `R"d(...)d"`. */
  delimited: (opts: DelimitedOpts): Pattern =>
    new Pattern({
      k: "delimited",
      open: opts.open !== undefined ? toPattern(opts.open) : undefined,
      capture: toPattern(opts.capture),
      openAfter: opts.openAfter !== undefined ? toPattern(opts.openAfter) : undefined,
      closePre: opts.closePre,
      closePost: opts.closePost ?? "",
    }),

  /** Matches a fenced code block (Markdown, Typst) with embedded language lookup from the info line. */
  fenced: (opts: FencedOpts): Pattern => {
    const langTag = freshTag("lang");
    const lang = (pat: PatInput): Pattern =>
      new Pattern({ k: "captureTag", tag: langTag, inner: toPattern(pat) });
    return new Pattern({
      k: "fenced",
      langTag,
      indent: opts.indent !== undefined ? toPattern(opts.indent) : undefined,
      fence: toPattern(opts.fence),
      afterFence: opts.afterFence !== undefined ? toPattern(opts.afterFence) : undefined,
      info: toPattern(opts.info(lang)),
      infoKind: opts.infoKind,
      newline: opts.newline !== undefined ? toPattern(opts.newline) : p.opt("\n"),
      maxLead: opts.maxLead,
      fenceKind: opts.fenceKind,
      trailingNewline: opts.trailingNewline ?? false,
    });
  },

  /** Matches a same-line backtick/inline code span closed by an identical delimiter run. */
  inlineDelim: (opts: InlineDelimOpts): Pattern =>
    new Pattern({
      k: "inlineDelim",
      delim: toPattern(opts.delim),
      emit: opts.emit,
    }),

  /** Matches a heredoc (`<<EOF` / `<<-EOF`) closed by a matching line. */
  heredoc: (opts: HeredocOpts): Pattern => {
    const delimTag = freshTag("delim");
    const capture = (pat: PatInput): Pattern =>
      new Pattern({ k: "captureTag", tag: delimTag, inner: toPattern(pat) });
    return new Pattern({
      k: "heredoc",
      delimTag,
      open: opts.open,
      openKind: opts.openKind,
      space: opts.space !== undefined ? toPattern(opts.space) : p.span(cs.ws),
      delim: toPattern(opts.delim(capture)),
      delimKind: opts.delimKind,
      restOfLine: opts.restOfLine !== undefined ? toPattern(opts.restOfLine) : undefined,
      strip: opts.strip,
      allowTrail: opts.allowTrail,
      bodyKind: opts.bodyKind,
      bodyEmbed: opts.bodyEmbed,
      bodyMode: opts.bodyMode,
      closeKind: opts.closeKind ?? opts.delimKind,
    });
  },

  /** Matches an indentation-delimited block scalar (e.g. YAML `|` / `>`). */
  indentBlock: (opts: IndentBlockOpts): Pattern => {
    const indentTag = freshTag("indent");
    const indentDigit = (pat: PatInput): Pattern =>
      new Pattern({ k: "captureTag", tag: indentTag, inner: toPattern(pat) });
    return new Pattern({
      k: "indentBlock",
      indentTag,
      header: toPattern(opts.header(indentDigit)),
      prefixByte: opts.prefixByte ?? "",
      emit: opts.emit,
    });
  },
} as const;

function digitRun(set: CharSet): Pattern {
  return p.seq(
    p.char(set),
    p.repeat(p.choice(p.char(set), p.seq("_", p.char(set)))),
  );
}

/** Strict numeric literal pattern (`[+-]?(0x...|0o...|0b...|digits(.digits)?(e[+-]?digits)?)`). */
export const STRICT_NUM: Pattern = p.seq(
  p.opt(p.char(cs.of("+-"))),
  p.choice(
    p.seq(p.choice("0x", "0X"), digitRun(cs.hex)),
    p.seq(p.choice("0o", "0O"), digitRun(cs.range("0", "7"))),
    p.seq(p.choice("0b", "0B"), digitRun(cs.of("01"))),
    p.seq(
      digitRun(cs.digit),
      p.opt(p.seq(".", digitRun(cs.digit))),
      p.opt(p.seq(p.char(cs.of("eE")), p.opt(p.char(cs.of("+-"))), digitRun(cs.digit))),
    ),
  ),
);

/** Unsigned integer or decimal float (`123`, `3.14`). */
export const SIMPLE_FLOAT: Pattern = p.seq(
  p.span(cs.digit, { min: 1 }),
  p.opt(p.seq(".", p.span(cs.digit, { min: 1 }))),
);

/** Skips a quoted literal (`"..."`, `'...'`, or `` `...` ``) inside `p.balanced`. */
export function quotedSkip(quote: string, multiline: boolean, raw = false): Pattern {
  if (raw) {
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

/** Skips a line comment (`prefix` through EOL) inside `p.balanced`. */
export function lineCommentSkip(prefix: string): Pattern {
  return p.seq(prefix, p.span(cs.not("\n")));
}

/** Skips a block comment (`open` through `close`) inside `p.balanced`. */
export function blockCommentSkip(open: string, close: string): Pattern {
  return p.seq(open, p.until(close, { consumeClose: true }));
}

/** Single-line backtick-quoted identifier (`` `default` ``, `` `my test` ``). */
export const BACKTICK_IDENT: Pattern = p.seq("`", p.span(cs.not("`\n"), { min: 1 }), "`");

/** Skips quoted strings (`"..."`, `'...'`, multiline `` `...` ``) inside `p.balanced`. */
export const BALANCED_QUOTES: Pattern = p.choice(
  quotedSkip('"', false),
  quotedSkip("'", false),
  quotedSkip("`", true, true),
);

/** Skips JS/TS quotes and comments (`//`, `/* ... *\/`) inside `p.balanced`. */
export const JS_BALANCED_SKIP: Pattern = p.choice(
  quotedSkip('"', false),
  quotedSkip("'", false),
  quotedSkip("`", true),
  lineCommentSkip("//"),
  blockCommentSkip("/*", "*/"),
);

/** Skips shell quotes and `#` comments inside `p.balanced`. */
export const HASH_BALANCED_SKIP: Pattern = p.choice(
  quotedSkip('"', true),
  quotedSkip("'", true, true),
  quotedSkip("`", true),
  lineCommentSkip("#"),
);

/** Matches paired-delimiter (`()`, `[]`, `{}`, `<>`) or flat-delimiter bodies with `\` escapes (Ruby/Perl/Elixir). */
export function pairedDelimBody(opts?: {
  readonly flat?: readonly string[];
  readonly singleLineFlat?: boolean;
}): Pattern {
  const esc = p.seq("\\", p.anyUtf8());
  const flatDelims = opts?.flat ?? ["/", "|", "!", "#"];
  const flatBody = (d: string) =>
    p.repeat(p.choice(esc, p.char(cs.not(opts?.singleLineFlat ? d + "\n" : d))));
  return p.choice(
    p.seq("(", p.balanced("(", ")", { skip: esc })),
    p.seq("[", p.balanced("[", "]", { skip: esc })),
    p.seq("{", p.balanced("{", "}", { skip: esc })),
    p.seq("<", p.balanced("<", ">", { skip: esc })),
    ...flatDelims.map((d) => p.seq(d, flatBody(d), d)),
  );
}
