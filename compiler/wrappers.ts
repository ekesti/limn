import {
  CCBit,
  commentBlock,
  commentEol,
  type LangMeta,
  type LangSpec,
  lit,
  type ModeDef,
  numberRule,
  patRule,
  quoted,
  type RuleCommon,
  type RuleDef,
  type TokenKey,
  tr,
  type TransSpec,
  VMOp,
  word,
  type WordTableDef,
  type WordTransDef,
} from "./ir.ts";
import { HEX_BYTES, pat, PAT_STRICT_NUM, type PatNode } from "./pat.ts";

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
  readonly nextRune?: boolean;
  readonly hexColor?: boolean;
}

export const identWord = (extra?: WordExtra): RuleDef =>
  word(CCBit.IdentStart, CCBit.IdentCont, extra);

export const hyphenWord = (extra?: WordExtra): RuleDef =>
  word(CCBit.IdentStart, CCBit.IdentCont | CCBit.Hyphen, extra);

export const cssIdentWord = (extra?: WordExtra): RuleDef =>
  word(CCBit.IdentStart | CCBit.Hyphen, CCBit.IdentCont | CCBit.Hyphen, extra);

export const tomlKeyWord = (extra?: WordExtra): RuleDef =>
  word(CCBit.IdentStart | CCBit.Digit, CCBit.IdentCont | CCBit.Hyphen, extra);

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
    readonly maxRepeat6?: boolean;
  },
): RuleDef => {
  const items: PatNode[] = [
    opts?.repeatPrefix
      ? pat.spanBytes(open, 1, opts.maxRepeat6 ? 6 : 0)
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

  if (opts?.nextRune) {
    return patRule(
      { firstBytes },
      pat.seq(
        pat.mark(0),
        pat.lit(ch),
        pat.anyUtf8(),
        pat.mark(1),
        ...(emit !== "plain" ? [pat.emit(0, 1, emit)] : []),
      ),
      common,
    );
  }

  const maxBody = opts?.maxLen !== undefined ? Math.max(0, opts.maxLen - open.length) : 0;

  if (opts?.hexColor) {
    const hexMatch = pat.seq(
      pat.choice(
        pat.spanBytes(HEX_BYTES, 8, 8),
        pat.spanBytes(HEX_BYTES, 6, 6),
        pat.spanBytes(HEX_BYTES, 4, 4),
        pat.spanBytes(HEX_BYTES, 3, 3),
      ),
      pat.notLook(pat.cls(contCC, opts.extraContBytes)),
      pat.mark(1),
      pat.emit(0, 1, "num"),
    );
    const identMatch = pat.seq(
      pat.cls(startCC),
      pat.span(contCC, opts.extraContBytes),
      pat.mark(1),
      ...(emit !== "plain" ? [pat.emit(0, 1, emit)] : []),
    );
    return patRule(
      { firstBytes },
      pat.seq(pat.mark(0), pat.lit(open), pat.choice(hexMatch, identMatch)),
      common,
    );
  }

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

export const prefixCssDot = (ch: string, opts?: PrefixedOpts): RuleDef =>
  prefixed(ch, CCBit.IdentStart | CCBit.Hyphen, CCBit.IdentCont | CCBit.Hyphen, opts);

export const prefixAlnum = (ch: string, opts?: PrefixedOpts): RuleDef =>
  prefixed(ch, CCBit.Alpha | CCBit.Digit, CCBit.Alpha | CCBit.Digit, opts);

export const prefixAlpha = (ch: string, opts?: PrefixedOpts): RuleDef =>
  prefixed(ch, CCBit.Alpha, CCBit.Alpha, opts);

export const prefixDotIdent = (ch: string, opts?: PrefixedOpts): RuleDef =>
  prefixed(ch, CCBit.IdentStart, CCBit.IdentCont | CCBit.Dot, opts);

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

export type InterpolationKind = "dollarBrace" | "hashBrace" | "backslashParen";

export interface CodeLangInput extends LangMeta {
  readonly aliases?: readonly string[];
  readonly keywords?: string;
  readonly types?: string;
  readonly constants?: string;
  readonly typeAfterKeywords?: string;
  readonly caseInsensitive?: boolean;
  readonly lineComments?: readonly string[];
  readonly blockComment?: readonly [string, string];
  readonly nestedBlockComments?: boolean;
  readonly quotes?: string;
  readonly multilineQuotes?: string;
  readonly rawQuotes?: string;
  readonly tripleQuotes?: boolean;
  readonly stringEscapes?: boolean;
  readonly interpolation?: {
    readonly kind: InterpolationKind;
    readonly quotes: string;
  };
  readonly typeAfterArrow?: boolean;
  readonly bangMacros?: boolean;
  readonly identStartExtra?: string;
  readonly identContExtra?: string;
  readonly prefixIdent?: {
    readonly prefixes: string;
    readonly contExtra?: string;
  };
  readonly cPreproc?: boolean;
  readonly cppRawStrings?: boolean;
  readonly rustRules?: boolean;
  readonly zigRules?: boolean;
  readonly phpTags?: boolean;
  readonly rubyRules?: boolean;
  readonly luaLongBrackets?: boolean;
  readonly nixRules?: boolean;
}

const CODE_PUNCT = ["{", "}", "(", ")", "[", "]", ",", ";", ":"] as const;
const CODE_OPER = [
  "+",
  "-",
  "*",
  "/",
  "%",
  "&",
  "|",
  "^",
  "~",
  "!",
  "=",
  "<",
  ">",
  "?",
] as const;

const RUBY_EXPR_KWDS = [
  "return",
  "when",
  "if",
  "unless",
  "while",
  "until",
  "and",
  "or",
  "not",
  "in",
  "then",
  "else",
  "elsif",
  "case",
  "do",
  "begin",
  "rescue",
  "ensure",
  "yield",
  "raise",
] as const;

const RUBY_EXPR_SET_OPER = new Set([
  "=",
  "~",
  "!",
  "&",
  "|",
  "?",
  "+",
  "-",
  "*",
  "/",
  "%",
  "<",
  ">",
  "^",
]);
const RUBY_EXPR_SET_PUNCT = new Set(["(", "[", "{", ",", ";", ":"]);
const RUBY_EXPR_CLEAR_PUNCT = new Set([")", "]", "}"]);

function buildInterpMode(
  name: string,
  quote: string,
  triple: boolean,
  multiline: boolean,
  stringEscapes: boolean | undefined,
  kind: InterpolationKind,
): ModeDef {
  const opener =
    kind === "dollarBrace" ? "${" : kind === "hashBrace" ? "#{" : "\\(";
  const rules: RuleDef[] = [
    lit([triple ? quote + quote + quote : quote], "str", tr.pop()),
    lit([opener], "kwd", tr.push("interpExpr")),
  ];
  if (stringEscapes) {
    rules.push(escapeRule("\\", "esc"));
  }
  return {
    name,
    defaultKind: "str",
    newlineTrans: multiline || triple ? tr.stay() : tr.pop(),
    rules,
  };
}

export function codeLang(spec: CodeLangInput): LangSpec {
  const isRuby = !!spec.rubyRules;

  const tables: WordTableDef[] = [];
  const mainGroups: Array<["kwd" | "type" | "const", string]> = [];
  if (spec.keywords) mainGroups.push(["kwd", spec.keywords]);
  if (spec.types) mainGroups.push(["type", spec.types]);
  if (spec.constants) mainGroups.push(["const", spec.constants]);
  tables.push({ foldCase: spec.caseInsensitive, groups: mainGroups });
  if (spec.rustRules) {
    tables.push({ groups: [["kwd", "static"]] });
  }

  const extraModes: ModeDef[] = [];
  const extraCont =
    (spec.identStartExtra ?? "") + (spec.identContExtra ?? "") || undefined;

  const interp = spec.interpolation;
  const quotes = spec.quotes ?? "";
  const multi = spec.multilineQuotes ?? "";
  const raw = spec.rawQuotes ?? "";

  // Build interpolation string modes once.
  const interpQuoteMeta: Array<{
    q: string;
    isMulti: boolean;
    isRaw: boolean;
    isInterp: boolean;
    tripleMode?: string;
    singleMode?: string;
  }> = [];
  for (let i = 0; i < quotes.length; i++) {
    const q = quotes[i]!;
    const isMulti = multi.includes(q);
    const isRaw = raw.includes(q);
    const isInterp = interp !== undefined && !isRaw && interp.quotes.includes(q);
    let tripleMode: string | undefined;
    let singleMode: string | undefined;
    if (spec.tripleQuotes && isInterp) {
      tripleMode = `interpStrTriple_${i}`;
      extraModes.push(
        buildInterpMode(tripleMode, q, true, true, spec.stringEscapes, interp.kind),
      );
    }
    if (isInterp) {
      singleMode = `interpStr_${i}`;
      extraModes.push(
        buildInterpMode(singleMode, q, false, isMulti, spec.stringEscapes, interp.kind),
      );
    }
    interpQuoteMeta.push({ q, isMulti, isRaw, isInterp, tripleMode, singleMode });
  }

  const buildCodeRules = (
    allowRegex: boolean,
    toExpr?: TransSpec,
    toVal?: TransSpec,
    valRetMode?: string,
  ): RuleDef[] => {
    const rules: RuleDef[] = [];
    const valTr = toVal;

    // Leading-dot floats (.5) precede dots and custom prefix rules.
    rules.push(numberRule({ dotLeading: true, trans: valTr }));

    if (spec.cPreproc) {
      rules.push(
        patRule(
          { firstBytes: "#" },
          pat.token(
            pat.seq(
              pat.lit("#"),
              pat.spanBytes(" \t"),
              pat.lit("include"),
              pat.notLook(pat.cls(CCBit.IdentCont)),
            ),
            "kwd",
          ),
          { atLineStart: true, trans: tr.push("ppInclude", "ppLine") },
        ),
        patRule(
          { firstBytes: "#" },
          pat.token(
            pat.seq(
              pat.lit("#"),
              pat.spanBytes(" \t"),
              pat.cls(CCBit.IdentStart),
              pat.span(CCBit.IdentCont),
            ),
            "kwd",
          ),
          { atLineStart: true, trans: tr.set("ppLine") },
        ),
        lit(["#"], "kwd", tr.set("ppLine"), { atLineStart: true }),
      );
    }

    if (spec.cppRawStrings) {
      rules.push(
        patRule(
          { firstBytes: "R" },
          pat.seq(
            pat.mark(0),
            pat.lit('R"'),
            pat.capDelim(" \t\n\r\\()", 0, 16),
            pat.lit("("),
            pat.scanCapEnclosed(")", '"', 1, 2),
            pat.emit(0, 2, "str"),
          ),
        ),
      );
    }

    if (spec.rustRules) {
      rules.push(
        patRule(
          { firstBytes: "#" },
          pat.seq(
            pat.mark(0),
            pat.lit("#"),
            pat.opt(pat.lit("!")),
            pat.lit("["),
            pat.balanced("[", "]", 1, 2, { quotes: true }),
            pat.emit(0, 2, "var"),
          ),
        ),
      );
      for (const pfx of ["br", "cr", "r"]) {
        rules.push(
          patRule(
            { firstBytes: pfx[0]! },
            pat.seq(
              pat.mark(0),
              pat.lit(pfx),
              pat.capRun("#", 1),
              pat.lit('"'),
              pat.scanCapEnclosed('"', "", 1, 2),
              pat.emit(0, 2, "str"),
            ),
          ),
        );
      }
      for (const pfx of ["br", "cr", "r"]) {
        rules.push(
          quoted('"', { prefix: pfx, emit: "str", multiline: true, raw: true }),
        );
      }
      for (const pfx of ["b", "c"]) {
        rules.push(
          quoted('"', {
            prefix: pfx,
            emit: "str",
            multiline: true,
            escapes: true,
          }),
        );
      }
      rules.push(
        // Rust char literal or lifetime ('a, 'static) in a single rule.
        patRule(
          { firstBytes: "'" },
          pat.seq(
            pat.mark(0),
            pat.lit("'"),
            pat.mark(1),
            pat.choice(
              pat.seq(
                pat.look(pat.lit("\\")),
                pat.scanEscape(),
                pat.mark(2),
                pat.lit("'"),
                pat.mark(3),
                pat.emit(0, 1, "str"),
                pat.emit(1, 2, "esc"),
                pat.emit(2, 3, "str"),
              ),
              pat.seq(
                pat.notLook(pat.bytes("'\n\\")),
                pat.anyUtf8(),
                pat.lit("'"),
                pat.mark(2),
                pat.emit(0, 2, "str"),
              ),
              pat.seq(
                pat.cls(CCBit.IdentStart),
                pat.span(CCBit.IdentCont),
                pat.mark(2),
                pat.emitTable(0, 2, 1, 2, 1, "type"),
              ),
            ),
          ),
        ),
        lit(["'"], "punct"),
      );
    }

    if (spec.zigRules) {
      rules.push(
        spanToEol("\\\\", "str"),
        prefixIdent("@", { emit: "func" }),
      );
    }

    if (spec.phpTags) {
      rules.push(lit(["<?php", "<?=", "?>"], "kwd"));
    }

    if (isRuby) {
      rules.push(
        patRule(
          { firstBytes: "=" },
          pat.seq(
            pat.mark(0),
            pat.lit("=begin"),
            pat.until("\n=end", 1, { consumeClose: true }),
            pat.spanNot("\n"),
            pat.mark(2),
            pat.emit(0, 2, "cmnt"),
          ),
          { atLineStart: true, trans: valTr },
        ),
        prefixIdent(":", {
          extraContBytes: "?!",
          prevNot: CCBit.IdentCont,
          emit: "const",
          trans: valTr,
        }),
      );
      if (allowRegex) {
        rules.push(
          regexRule("imxouesn", { allowDoubleSlash: true, trans: valTr }),
        );
      }
    }

    if (spec.luaLongBrackets) {
      rules.push(
        patRule(
          { firstBytes: "-" },
          pat.seq(
            pat.mark(0),
            pat.lit("--["),
            pat.capRun("=", 0),
            pat.lit("["),
            pat.scanCapEnclosed("]", "]", 1, 2),
            pat.emit(0, 2, "cmnt", { todo: true }),
          ),
        ),
        patRule(
          { firstBytes: "[" },
          pat.seq(
            pat.mark(0),
            pat.lit("["),
            pat.capRun("=", 0),
            pat.lit("["),
            pat.scanCapEnclosed("]", "]", 1, 2),
            pat.emit(0, 2, "str"),
          ),
        ),
      );
    }

    if (spec.nixRules) {
      rules.push(
        lit(["''"], "str", tr.push("nixStr")),
        prefixIdent("<", {
          extraContBytes: "-./",
          closeByte: ">".charCodeAt(0),
          emit: "str",
        }),
        patRule(
          { firstBytes: "." },
          pat.token(
            pat.seq(
              pat.lit("../"),
              pat.span(CCBit.IdentCont, "/.-+"),
            ),
            "str",
          ),
        ),
        patRule(
          { firstBytes: "/" },
          pat.token(
            pat.seq(
              pat.lit("/"),
              pat.notLook(pat.bytes("*/")),
              pat.span(CCBit.IdentCont, "/.-+", 1),
            ),
            "str",
          ),
          { boundaryBytes: " \t\n=[(" },
        ),
      );
    }

    if (spec.prefixIdent?.prefixes) {
      for (let i = 0; i < spec.prefixIdent.prefixes.length; i++) {
        rules.push(
          prefixIdent(spec.prefixIdent.prefixes[i]!, {
            extraContBytes: spec.prefixIdent.contExtra,
            emit: "var",
            trans: valTr,
          }),
        );
      }
    }

    if (spec.lineComments?.length) {
      rules.push(commentEol(spec.lineComments, { emitTodo: true }));
    }
    if (spec.blockComment) {
      rules.push(
        commentBlock(spec.blockComment[0], spec.blockComment[1], {
          nested: spec.nestedBlockComments,
          emitTodo: true,
        }),
      );
    }

    for (const qm of interpQuoteMeta) {
      if (spec.tripleQuotes) {
        if (qm.tripleMode) {
          rules.push(
            lit([qm.q + qm.q + qm.q], "str", tr.push(qm.tripleMode, valRetMode)),
          );
        } else {
          rules.push(
            quoted(qm.q, {
              emit: "str",
              triple: true,
              multiline: true,
              raw: qm.isRaw,
              escapes: !qm.isRaw && !!spec.stringEscapes,
              trans: valTr,
            }),
          );
        }
      }

      if (qm.singleMode) {
        rules.push(lit([qm.q], "str", tr.push(qm.singleMode, valRetMode)));
      } else if (!spec.rustRules || qm.q !== "'") {
        rules.push(
          quoted(qm.q, {
            emit: "str",
            multiline: qm.isMulti,
            raw: qm.isRaw,
            escapes: !qm.isRaw && !!spec.stringEscapes,
            trans: valTr,
          }),
        );
      }
    }

    if (spec.typeAfterArrow) {
      rules.push(lit(["->"], "oper", tr.push("typeExpect", valRetMode)));
    }

    rules.push(
      lit(["...", ".."], "punct", valTr),
      lit(["."], "punct", tr.push("afterDot", valRetMode)),
    );

    const wordTrans: WordTransDef[] = [];
    for (const kw of (spec.typeAfterKeywords ?? "").split(/\s+/).filter(Boolean)) {
      wordTrans.push({ word: kw, trans: tr.push("typeExpect", valRetMode) });
    }
    if (isRuby) {
      for (const kw of RUBY_EXPR_KWDS) {
        wordTrans.push({ word: kw, trans: toExpr ?? tr.stay() });
      }
    }

    rules.push(
      identWord({
        extraStartBytes: spec.identStartExtra,
        extraContBytes: extraCont,
        table: 0,
        bangMacro: spec.bangMacros,
        callParenSpaces: true,
        wordTrans: wordTrans.length > 0 ? wordTrans : undefined,
        fallbackKind: "plain",
        trans: valTr,
      }),
      numberRule({ trans: valTr }),
    );

    if (isRuby) {
      const pSet = CODE_PUNCT.filter((p) => RUBY_EXPR_SET_PUNCT.has(p));
      const pClear = CODE_PUNCT.filter((p) => RUBY_EXPR_CLEAR_PUNCT.has(p));
      const oSet = CODE_OPER.filter((o) => RUBY_EXPR_SET_OPER.has(o));
      const oRest = CODE_OPER.filter((o) => !RUBY_EXPR_SET_OPER.has(o));
      if (pSet.length) rules.push(lit(pSet, "punct", toExpr));
      if (pClear.length) rules.push(lit(pClear, "punct", valTr));
      if (oSet.length) rules.push(lit(oSet, "oper", toExpr));
      if (oRest.length) rules.push(lit(oRest, "oper"));
    } else {
      rules.push(lit(CODE_PUNCT, "punct"), lit(CODE_OPER, "oper"));
    }

    return rules;
  };

  const modes: ModeDef[] = [];
  if (isRuby) {
    modes.push(
      {
        name: "root",
        skipSpaces: true,
        rules: buildCodeRules(true, undefined, tr.set("rootVal"), "rootVal"),
      },
      {
        name: "rootVal",
        skipSpaces: true,
        newlineTrans: tr.set("root"),
        rules: buildCodeRules(false, tr.set("root"), undefined, "rootVal"),
      },
    );
  } else {
    modes.push({
      name: "root",
      skipSpaces: true,
      rules: buildCodeRules(false),
    });
  }

  modes.push(
    {
      name: "afterDot",
      skipSpaces: true,
      defaultTrans: tr.popReconsume(),
      rules: [
        identWord({
          extraStartBytes: spec.identStartExtra,
          extraContBytes: extraCont,
          callParenSpaces: true,
          fallbackKind: "plain",
          trans: tr.pop(),
        }),
      ],
    },
    {
      name: "typeExpect",
      skipSpaces: true,
      defaultTrans: tr.popReconsume(),
      rules: [
        identWord({
          extraStartBytes: spec.identStartExtra,
          extraContBytes: extraCont,
          table: 0,
          fallbackKind: "type",
          trans: tr.pop(),
        }),
      ],
    },
  );

  if (interp) {
    const openB = interp.kind === "backslashParen" ? "(" : "{";
    const closeB = interp.kind === "backslashParen" ? ")" : "}";
    if (isRuby) {
      modes.push(
        {
          name: "interpExpr",
          skipSpaces: true,
          rules: [
            lit([openB], "punct", tr.push("interpNested", "interpExprVal")),
            lit([closeB], "kwd", tr.pop()),
            ...buildCodeRules(
              true,
              undefined,
              tr.set("interpExprVal"),
              "interpExprVal",
            ),
          ],
        },
        {
          name: "interpExprVal",
          skipSpaces: true,
          newlineTrans: tr.set("interpExpr"),
          rules: [
            lit([openB], "punct", tr.push("interpNested", "interpExprVal")),
            lit([closeB], "kwd", tr.pop()),
            ...buildCodeRules(
              false,
              tr.set("interpExpr"),
              undefined,
              "interpExprVal",
            ),
          ],
        },
        {
          name: "interpNested",
          skipSpaces: true,
          rules: [
            lit([openB], "punct", tr.push("interpNested", "interpNestedVal")),
            lit([closeB], "punct", tr.pop()),
            ...buildCodeRules(
              true,
              undefined,
              tr.set("interpNestedVal"),
              "interpNestedVal",
            ),
          ],
        },
        {
          name: "interpNestedVal",
          skipSpaces: true,
          newlineTrans: tr.set("interpNested"),
          rules: [
            lit([openB], "punct", tr.push("interpNested", "interpNestedVal")),
            lit([closeB], "punct", tr.pop()),
            ...buildCodeRules(
              false,
              tr.set("interpNested"),
              undefined,
              "interpNestedVal",
            ),
          ],
        },
      );
    } else {
      const rootRules = modes[0]!.rules;
      modes.push(
        {
          name: "interpExpr",
          skipSpaces: true,
          rules: [
            lit([openB], "punct", tr.push("interpNested")),
            lit([closeB], "kwd", tr.pop()),
            ...rootRules,
          ],
        },
        {
          name: "interpNested",
          skipSpaces: true,
          rules: [
            lit([openB], "punct", tr.push("interpNested")),
            lit([closeB], "punct", tr.pop()),
            ...rootRules,
          ],
        },
      );
    }
  }

  modes.push(...extraModes);

  if (spec.nixRules) {
    modes.push({
      name: "nixStr",
      defaultKind: "str",
      newlineTrans: tr.stay(),
      rules: [
        lit(["'''", "''$"], "esc"),
        escapeRule("''\\", "esc"),
        lit(["''"], "str", tr.pop()),
        lit(["${"], "kwd", tr.push("interpExpr")),
      ],
    });
  }

  if (spec.cPreproc) {
    const rootRules = modes[0]!.rules;
    modes.push(
      {
        name: "ppLine",
        skipSpaces: true,
        newlineTrans: tr.set("root"),
        rules: [lit(["\\\r\n", "\\\n"], "plain"), ...rootRules],
      },
      {
        name: "ppInclude",
        skipSpaces: true,
        newlineTrans: tr.set("root"),
        defaultTrans: tr.popReconsume(),
        rules: [
          patRule(
            { firstBytes: "<" },
            pat.token(pat.seq(pat.lit("<"), pat.spanNot(">\n"), pat.lit(">")), "str"),
            { trans: tr.set("ppSkipEol") },
          ),
        ],
      },
      {
        name: "ppSkipEol",
        defaultKind: "plain",
        newlineTrans: tr.set("root"),
        rules: [],
      },
    );
  }

  return {
    name: spec.name,
    aliases: spec.aliases,
    group: spec.group,
    extensions: spec.extensions,
    filenames: spec.filenames,
    tables,
    modes,
  };
}

export function stylesheetLang(
  meta: LangMeta & { readonly aliases?: readonly string[] },
  isScss: boolean,
): LangSpec {
  const sharedHead: RuleDef[] = [
    commentBlock("/*", "*/", { emitTodo: false }),
    ...(isScss ? [commentEol(["//"], { emitTodo: false })] : []),
    quoted('"', { emit: "str" }),
    quoted("'", { emit: "str" }),
    prefixCssDot("@", { emit: "kwd" }),
    ...(isScss ? [prefixCssDot("$", { emit: "var" })] : []),
  ];
  const cssFuncCall = patRule(
    { firstCC: CCBit.IdentStart | CCBit.Hyphen },
    pat.seq(
      pat.mark(0),
      pat.cls(CCBit.IdentStart | CCBit.Hyphen),
      pat.span(CCBit.IdentCont | CCBit.Hyphen),
      pat.mark(1),
      pat.look(pat.lit("(")),
      pat.emitTable(0, 1, 0, 1, 0, "func"),
    ),
  );
  const sharedTail: RuleDef[] = [
    lit(["(", ")", "[", "]", ",", ";", ":"], "punct"),
    patRule(
      { firstBytes: "0123456789." },
      pat.token(
        pat.seq(
          pat.choice(
            pat.seq(pat.lit("."), pat.cls(CCBit.Digit)),
            pat.cls(CCBit.Digit),
          ),
          pat.span(CCBit.Digit, "."),
          pat.spanBytes("abcdefghijklmnopqrstuvwxyz%"),
        ),
        "num",
      ),
    ),
    lit(["!important"], "kwd"),
    prefixCssDot(".", { emit: "type" }),
  ];
  return {
    ...meta,
    aliases: isScss ? ["sass", "less"] : undefined,
    tables: [{ groups: [["const", "inherit initial unset none auto"]] }],
    modes: [
      {
        name: "root",
        skipSpaces: true,
        rules: [
          ...sharedHead,
          prefixHyphen("#", { emit: "type" }),
          prefixAlnum("#", { emit: "type" }),
          lit(["{"], "punct", tr.push("block")),
          lit(["}"], "punct"),
          ...sharedTail,
          cssFuncCall,
          cssIdentWord({ table: 0 }),
        ],
      },
      {
        name: "block",
        skipSpaces: true,
        rules: [
          ...sharedHead,
          prefixHyphen("#", { emit: "type", hexColor: true }),
          prefixAlnum("#", { emit: "type", hexColor: true }),
          lit(["{"], "punct", tr.push("block")),
          lit(["}"], "punct", tr.pop()),
          ...sharedTail,
          cssFuncCall,
          cssIdentWord({
            table: 0,
            afterPat: { kind: "prop", guardBytes: ":", node: pat.lit(":") },
          }),
        ],
      },
    ],
  };
}
