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
): RuleDef =>
  patRule(
    { firstBytes: prefix[0]! },
    pat.seq(
      pat.mark(0),
      pat.lit(prefix),
      pat.anyUtf8(),
      pat.mark(1),
      ...(emit !== "plain" ? [pat.emit(0, 1, emit)] : []),
    ),
    opts,
  );

/** Compiles a balanced delimiter span (`${...}`, `#[...]`, etc.) into VMOp.Pat. */
export const balanced = (
  open: string,
  close: string,
  emit: TokenKey,
  opts?: RuleCommon & { readonly handleQuotes?: boolean },
): RuleDef =>
  patRule(
    { firstBytes: open[0]! },
    pat.seq(
      pat.mark(0),
      pat.lit(open),
      pat.balanced(open[open.length - 1]!, close, 1, 2, {
        quotes: opts?.handleQuotes,
      }),
      ...(emit !== "plain" ? [pat.emit(0, 2, emit)] : []),
    ),
    opts,
  );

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
      pat.mark(0),
      pat.lit("/"),
      opts?.allowDoubleSlash ? pat.notLook(pat.lit("*")) : pat.notLook(pat.bytes("/*")),
      pat.mark(1),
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
      pat.mark(2),
      pat.lit("/"),
      pat.mark(3),
      ...(flags ? [pat.spanBytes(flags)] : []),
      pat.mark(4),
      pat.emit(0, 1, "punct"),
      pat.embedDirect(1, 2, "regex", "str"),
      pat.emit(2, 3, "punct"),
      pat.emit(3, 4, "kwd"),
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

  const maxBody = opts?.maxLen !== undefined ? Math.max(0, opts.maxLen - open.length) : 0;

  const bodyItems: PatNode[] = [];
  if (opts?.stopBytes) {
    bodyItems.push(pat.spanNot(opts.stopBytes, opts.requireNonEmptyBody ? 1 : 0));
  } else if (startCC !== 0) {
    bodyItems.push(
      pat.cls(startCC),
      pat.span(contCC, opts?.extraContBytes, 0, maxBody > 0 ? maxBody - 1 : 0),
    );
  } else {
    bodyItems.push(
      pat.span(contCC, opts?.extraContBytes, opts?.requireNonEmptyBody ? 1 : 0, maxBody),
    );
  }

  const seqItems: PatNode[] = [
    pat.mark(0),
    pat.lit(open),
    pat.mark(1),
    ...bodyItems,
    pat.mark(2),
  ];
  if (opts?.closeByte) {
    seqItems.push(pat.lit(String.fromCharCode(opts.closeByte)));
  }
  seqItems.push(pat.mark(3));
  if (opts?.table !== undefined) {
    seqItems.push(pat.emitTable(0, 3, 1, 2, opts.table, emit));
  } else if (emit !== "plain") {
    seqItems.push(pat.emit(0, 3, emit));
  }
  return patRule({ firstBytes }, pat.seq(...seqItems), common);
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
          pat.mark(0),
          pat.spanNot(stopBytes, 1),
          pat.mark(1),
          pat.emitTable(0, 1, 0, 1, opts.table, "plain", { requireHit: true }),
        ),
        pat.seq(
          pat.mark(0),
          pat.spanNot(stopBytes, 1),
          pat.mark(1),
          pat.look(pat.seq(pat.spanBytes(" \t"), pat.lit("("))),
          pat.emit(0, 1, "func"),
        ),
        pat.spanNot(stopBytes, 1),
      );
    } else {
      alts.push(
        pat.seq(
          pat.mark(0),
          pat.spanNot(stopBytes, 1),
          pat.mark(1),
          pat.emitTable(0, 1, 0, 1, opts.table, fb),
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
