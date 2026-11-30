import {
  CCBit,
  patRule,
  type RuleCommon,
  type RuleDef,
  type TokenKey,
  VMOp,
  word,
} from "../../tools/compiler/ir.ts";
import { pat, PAT_STRICT_NUM, type PatNode } from "./pat.ts";

// Short word and pattern authoring helpers compiled straight to the 6-op VM IR.
type WordExtra = Partial<
  Omit<Extract<RuleDef, { op: VMOp.Word }>, "op" | "startCC" | "contCC">
>;

export interface PrefixedOpts extends RuleCommon {
  readonly emit?: TokenKey;
  readonly table?: number;
  readonly prefix?: string;
  readonly extraContBytes?: string;
  readonly stopBytes?: string;
  readonly closeByte?: number;
  readonly maxLen?: number;
  readonly requireNonEmptyBody?: boolean;
}

export const identWord = (extra?: WordExtra): RuleDef =>
  word(CCBit.IdentStart, CCBit.IdentCont, extra);

export const hyphenWord = (extra?: WordExtra): RuleDef =>
  word(CCBit.IdentStart, CCBit.IdentCont | CCBit.Hyphen, extra);

/** Matches a literal prefix followed by a single UTF-8 code point (e.g. `\.`, `\$`). */
export const nextRuneRule = (
  prefix: string,
  emit: TokenKey = "esc",
  opts?: RuleCommon,
): RuleDef => {
  const body = pat.seq(pat.lit(prefix), pat.anyUtf8());
  return patRule(
    { firstBytes: prefix[0]! },
    emit !== "plain" ? pat.token(body, emit) : body,
    opts,
  );
};

/** Compiles a balanced delimiter span (`${...}`, `#[...]`, etc.) into VMOp.Pat. */
export const balanced = (
  open: string,
  close: string,
  emit: TokenKey,
  opts?: RuleCommon & { readonly handleQuotes?: boolean },
): RuleDef => {
  const body = pat.seq(
    pat.lit(open),
    pat.balanced(open[open.length - 1]!, close, {
      quotes: opts?.handleQuotes,
    }),
  );
  return patRule(
    { firstBytes: open[0]! },
    emit !== "plain" ? pat.token(body, emit) : body,
    opts,
  );
};

/** Compiles an escape sequence rule into VMOp.Pat. */
export const escapeRule = (prefix: string, emit: TokenKey = "esc"): RuleDef =>
  prefix === "\\"
    ? patRule({ firstBytes: "\\" }, pat.token(pat.scanEscape(), emit))
    : patRule(
        { firstBytes: prefix[0]! },
        pat.token(pat.seq(pat.lit(prefix), pat.opt(pat.notCls(""))), emit),
      );

/** Compiles a prefix-to-EOL span rule into VMOp.Pat. */
export const spanToEol = (
  open: string,
  emit: TokenKey,
  opts?: RuleCommon & {
    readonly stopBytes?: string;
    readonly repeatPrefix?: boolean;
    readonly requireSpaceAfter?: boolean;
    readonly trimRight?: boolean;
    readonly maxRepeat?: number;
  },
): RuleDef => {
  const items: PatNode[] = [
    opts?.repeatPrefix
      ? pat.spanBytes(open, 1, opts.maxRepeat ?? 0)
      : pat.lit(open),
  ];
  if (opts?.requireSpaceAfter) items.push(pat.spaceOrEof());
  const stop = opts?.stopBytes
    ? opts.stopBytes.includes("\n")
      ? opts.stopBytes
      : opts.stopBytes + "\n"
    : "\n";
  items.push(pat.spanNot(stop));
  return patRule(
    { firstBytes: open[0]! },
    pat.token(pat.seq(...items), emit, { trimRight: opts?.trimRight }),
    opts,
  );
};

/** Compiles an inline `/regex/flags` literal (embedding the `regex` grammar) into VMOp.Pat. */
export const regexRule = (
  flags: string,
  opts?: RuleCommon & { readonly allowDoubleSlash?: boolean },
): RuleDef =>
  patRule(
    { firstBytes: "/" },
    pat.seq(
      pat.token(pat.lit("/"), "punct"),
      opts?.allowDoubleSlash
        ? pat.notLook(pat.lit("*"))
        : pat.notLook(pat.bytes("/*")),
      pat.embed(
        pat.repeat(
          pat.choice(
            pat.spanNot("/[\\\n", 1),
            pat.seq(pat.lit("\\"), pat.notCls("\n")),
            pat.seq(
              pat.lit("["),
              pat.repeat(
                pat.choice(
                  pat.spanNot("]\\\n", 1),
                  pat.seq(pat.lit("\\"), pat.notCls("\n")),
                ),
              ),
              pat.lit("]"),
            ),
          ),
        ),
        { direct: "regex", fallback: "str" },
      ),
      pat.token(pat.lit("/"), "punct"),
      ...(flags ? [pat.token(pat.spanBytes(flags), "kwd")] : []),
    ),
    opts,
  );

/** Compiles a sigil-prefixed token rule into VMOp.Pat. */
export const prefixed = (
  ch: string,
  startCC: number,
  contCC: number,
  opts?: PrefixedOpts,
): RuleDef => {
  const emit = opts?.emit ?? "plain";
  const open = opts?.prefix ?? ch;
  const firstBytes = open[0]!;
  const common: RuleCommon = {
    atLineStart: opts?.atLineStart,
    prevNot: opts?.prevNot,
    boundaryBytes: opts?.boundaryBytes,
    trans: opts?.trans,
  };

  const maxBody =
    opts?.maxLen !== undefined ? Math.max(0, opts.maxLen - open.length) : 0;

  const bodyItems: PatNode[] = [];
  if (opts?.stopBytes) {
    bodyItems.push(
      pat.spanNot(opts.stopBytes, opts.requireNonEmptyBody ? 1 : 0),
    );
  } else if (startCC !== 0) {
    bodyItems.push(
      pat.cls(startCC),
      pat.span(contCC, opts?.extraContBytes, 0, maxBody > 0 ? maxBody - 1 : 0),
    );
  } else {
    bodyItems.push(
      pat.span(
        contCC,
        opts?.extraContBytes,
        opts?.requireNonEmptyBody ? 1 : 0,
        maxBody,
      ),
    );
  }

  const closeItems: PatNode[] = opts?.closeByte
    ? [pat.lit(String.fromCharCode(opts.closeByte))]
    : [];

  if (opts?.table !== undefined) {
    return patRule(
      { firstBytes },
      pat.seq(
        pat.mark("start"),
        pat.lit(open),
        pat.mark("bodyStart"),
        ...bodyItems,
        pat.mark("bodyEnd"),
        ...closeItems,
        pat.mark("end"),
        pat.emitTable("start", "end", "bodyStart", "bodyEnd", opts.table, emit),
      ),
      common,
    );
  }

  const full = pat.seq(pat.lit(open), ...bodyItems, ...closeItems);
  return patRule(
    { firstBytes },
    emit !== "plain" ? pat.token(full, emit) : full,
    common,
  );
};

export const prefixIdent = (ch: string, opts?: PrefixedOpts): RuleDef =>
  prefixed(ch, CCBit.IdentStart, CCBit.IdentCont, opts);

export const prefixHyphen = (ch: string, opts?: PrefixedOpts): RuleDef =>
  prefixed(ch, CCBit.IdentStart, CCBit.IdentCont | CCBit.Hyphen, opts);

export const prefixAlnum = (ch: string, opts?: PrefixedOpts): RuleDef =>
  prefixed(ch, CCBit.Alpha | CCBit.Digit, CCBit.Alpha | CCBit.Digit, opts);

export const prefixAlpha = (ch: string, opts?: PrefixedOpts): RuleDef =>
  prefixed(ch, CCBit.Alpha, CCBit.Alpha, opts);

/** Compiles a bareword rule (any non-stopBytes run) into VMOp.Pat. */
export const bareword = (
  stopBytes: string,
  opts?: RuleCommon & {
    readonly table?: number;
    readonly fallbackKind?: TokenKey;
    readonly strictNum?: boolean;
    readonly callParenSpaces?: boolean;
  },
): RuleDef => {
  const fb = opts?.fallbackKind ?? "plain";
  const wordEnd = pat.look(pat.choice(pat.atLimit(), pat.bytes(stopBytes)));
  const alts: PatNode[] = [];
  if (opts?.strictNum) {
    alts.push(pat.token(pat.seq(PAT_STRICT_NUM, wordEnd), "num"));
  }
  if (opts?.table !== undefined) {
    if (opts.callParenSpaces) {
      alts.push(
        pat.seq(
          pat.mark("wordStart"),
          pat.spanNot(stopBytes, 1),
          pat.mark("wordEnd"),
          pat.emitTable(
            "wordStart",
            "wordEnd",
            "wordStart",
            "wordEnd",
            opts.table,
            "plain",
            { requireHit: true },
          ),
        ),
        pat.seq(
          pat.token(pat.spanNot(stopBytes, 1), "func"),
          pat.look(pat.seq(pat.spanBytes(" \t"), pat.lit("("))),
        ),
        pat.spanNot(stopBytes, 1),
      );
    } else {
      alts.push(
        pat.seq(
          pat.mark("wordStart"),
          pat.spanNot(stopBytes, 1),
          pat.mark("wordEnd"),
          pat.emitTable(
            "wordStart",
            "wordEnd",
            "wordStart",
            "wordEnd",
            opts.table,
            fb,
          ),
        ),
      );
    }
  } else {
    alts.push(
      fb !== "plain"
        ? pat.token(pat.spanNot(stopBytes, 1), fb)
        : pat.spanNot(stopBytes, 1),
    );
  }
  const node = alts.length === 1 ? alts[0]! : pat.choice(...alts);
  return patRule({ notFirstBytes: stopBytes }, node, opts);
};
