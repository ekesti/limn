import { defineLang, type GrammarBuilder, type ModeBuilder } from "../builder.ts";
import { type CharSet, cs } from "../charset.ts";
import { type CodeContext, interpExprPair, softDemotePattern } from "../constructs.ts";
import { esc, type EscapeSpec } from "../escape.ts";
import { sigilIdent } from "../helpers.ts";
import {
  blockCommentSkip,
  lineCommentSkip,
  p,
  type PatInput,
  type Pattern,
  quotedSkip,
} from "../pattern.ts";
import {
  blockComment,
  CODE_OPER,
  CODE_PUNCT,
  ident,
  lineComment,
  lit,
  type ModeRef,
  number,
  rule,
  string,
  type SyntaxLang,
  type SyntaxLangMeta,
  type SyntaxRule,
  type SyntaxWordCheck,
  type SyntaxWordTrans,
  type Trans,
} from "../rules.ts";
import { words } from "../words.ts";

export type InterpOpen = "${" | "$(" | "#{" | "\\(" | "{";

export interface CodeStringInterp {
  readonly open: InterpOpen;
  readonly bareDollar?: boolean;
  /** Support `:format_spec` at top level of `{...}` interpolation (`"nested"` also allows nested `{...}` inside the format spec). */
  readonly formatSpec?: boolean | "nested";
  /** Disallow line comments inside interpolation expressions. */
  readonly noLineComments?: boolean;
}

export interface CodeStringSpec {
  readonly quote: string;
  readonly prefix?:
    | string
    | readonly string[]
    | { readonly text: string | readonly string[]; readonly fold?: boolean };
  readonly escape?: EscapeSpec;
  readonly escLits?: readonly string[];
  readonly multiline?: boolean;
  readonly triple?: boolean;
  readonly interp?: InterpOpen | CodeStringInterp;
  readonly extraRules?:
    | readonly SyntaxRule[]
    | ((g: GrammarBuilder, ctx: { readonly interpExpr?: ModeRef }) => readonly SyntaxRule[]);
}

export interface CodeLangInput extends SyntaxLangMeta {
  readonly words: {
    readonly keywords?: string;
    readonly softKeywords?: string;
    readonly softKeywordKeepBefore?: string;
    readonly types?: string;
    readonly constants?: string;
    readonly foldCase?: boolean;
    readonly start?: CharSet;
    readonly cont?: CharSet;
    readonly rawIdent?: Pattern;
    readonly genericCall?: "<>" | "[]";
    readonly typeAfter?: string;
    readonly typeAfterArrow?: boolean | "spaced";
    readonly funcAfter?: string;
    readonly varAfter?: string;
    readonly checks?: readonly SyntaxWordCheck[];
    readonly callChecks?: readonly SyntaxWordCheck[];
  };
  readonly afterDot?: "member" | "noSpace" | false;
  readonly afterDotKeywords?: string;
  readonly dotLeadingNumber?: boolean;
  readonly comments?: {
    readonly line?: string | readonly string[];
    readonly block?: readonly [string, string];
    readonly nested?: boolean;
  };
  readonly strings?: readonly CodeStringSpec[];
  readonly numberSuffix?: PatInput;
  readonly sigils?: {
    readonly prefixes: string;
    readonly cont?: CharSet;
  };
  readonly rules?:
    | readonly SyntaxRule[]
    | ((g: GrammarBuilder, ctx: CodeContext) => readonly SyntaxRule[]);
}

const charLitSkip = p.choice(
  p.seq("'", p.look("\\"), p.escape(esc.backslash("hex2", "u4", "u8", "uBrace", "oct3")), "'"),
  p.seq("'", p.notLook(p.char(cs.of("'\n\\"))), p.anyUtf8(), "'"),
);

function commentSkips(comments: CodeLangInput["comments"]): Pattern[] {
  const out: Pattern[] = [];
  if (comments?.line) {
    const prefixes = typeof comments.line === "string" ? [comments.line] : comments.line;
    for (const prefix of prefixes) out.push(lineCommentSkip(prefix));
  }
  if (comments?.block) {
    out.push(blockCommentSkip(comments.block[0], comments.block[1]));
  }
  return out;
}

function genericCallPat(kind: "<>" | "[]", comments: CodeLangInput["comments"]) {
  const skip = p.choice(
    quotedSkip('"', true),
    charLitSkip,
    ...commentSkips(comments),
    ...(kind === "<>" ? ["->"] : []),
  );
  const open = kind === "<>" ? "<" : "[";
  const close = kind === "<>" ? ">" : "]";
  const rejectNext = kind === "<>" ? " \t\r\n=" : " \t\r\n]";
  return p.limit(
    128,
    p.seq(
      ...(kind === "<>" ? [p.opt("::")] : []),
      open,
      p.notLook(p.char(cs.of(rejectNext))),
      p.balanced(open, close, {
        skip,
        requireClose: true,
        stop: cs.of("\n;{}"),
      }),
      p.span(cs.ws),
      "(",
    ),
  );
}

function normalizePrefix(
  prefix: CodeStringSpec["prefix"],
): { readonly texts: readonly string[]; readonly fold?: boolean } | undefined {
  if (!prefix) return undefined;
  if (typeof prefix === "string") return { texts: [prefix] };
  if (Array.isArray(prefix)) return { texts: prefix };
  const pObj = prefix as { readonly text: string | readonly string[]; readonly fold?: boolean };
  const texts = typeof pObj.text === "string" ? [pObj.text] : pObj.text;
  return { texts, fold: pObj.fold };
}

const CODE_SOFT_DEMOTE_CHARS = "=:,;)]}.?+-*/^%&|!<>([\r\n";

export function codeLang(spec: CodeLangInput): SyntaxLang {
  const allKwds = [spec.words.keywords, spec.words.softKeywords].filter(Boolean).join(" ") || undefined;
  const mainTable = words({
    foldCase: spec.words.foldCase,
    kwd: allKwds,
    type: spec.words.types,
    const: spec.words.constants,
  });
  const hardTable = spec.words.softKeywords
    ? words({
        foldCase: spec.words.foldCase,
        kwd: spec.words.keywords,
        type: spec.words.types,
        const: spec.words.constants,
      })
    : undefined;

  const startSet = spec.words.start ?? cs.identStart;
  const contSet = spec.words.cont ?? cs.identCont;

  let interpOpen: InterpOpen | undefined;
  let interpFormatSpec: boolean | "nested" = false;
  let interpNoLineComments = false;
  for (const s of spec.strings ?? []) {
    if (!s.interp) continue;
    const open = typeof s.interp === "string" ? s.interp : s.interp.open;
    if (interpOpen && interpOpen !== open) {
      throw new Error(`${spec.name}: conflicting interpolation openers ${interpOpen} vs ${open}`);
    }
    interpOpen = open;
    if (typeof s.interp === "object") {
      if (s.interp.formatSpec === "nested") interpFormatSpec = "nested";
      else if (s.interp.formatSpec && !interpFormatSpec) interpFormatSpec = true;
      if (s.interp.noLineComments) interpNoLineComments = true;
    }
  }

  return defineLang(
    {
      name: spec.name,
      aliases: spec.aliases,
      group: spec.group,
      extensions: spec.extensions,
      filenames: spec.filenames,
      internal: spec.internal,
      rustCfg: spec.rustCfg,
    },
    (g) => {
      const genericPat = spec.words.genericCall
        ? genericCallPat(spec.words.genericCall, spec.comments)
        : undefined;
      const genericChecks: readonly SyntaxWordCheck[] | undefined = genericPat
        ? [{ when: "onFallback", match: genericPat, emit: "func" }]
        : undefined;
      const softChecks: readonly SyntaxWordCheck[] | undefined = hardTable
        ? (() => {
            const keep = new Set((spec.words.softKeywordKeepBefore ?? "").split(""));
            const keepEol = keep.has("\n");
            const chars = [...CODE_SOFT_DEMOTE_CHARS]
              .filter((c) => !keep.has(c) && (!keepEol || (c !== "\r" && c !== "\n")))
              .join("");
            const match = softDemotePattern(chars, {
              keepEol,
              blockComment: spec.comments?.block,
              lineComment: spec.comments?.line,
            });
            return [
              {
                when: "onTableHit" as const,
                skipTable: hardTable,
                match,
                emit: "plain" as const,
              },
            ];
          })()
        : undefined;
      const afterDotChecks =
        spec.words.callChecks?.length || genericChecks?.length
          ? [...(spec.words.callChecks ?? []), ...(genericChecks ?? [])]
          : undefined;
      const rootChecks =
        softChecks?.length || spec.words.checks?.length || afterDotChecks?.length
          ? [...(softChecks ?? []), ...(spec.words.checks ?? []), ...(afterDotChecks ?? [])]
          : undefined;

      const rawIdent = spec.words.rawIdent;
      const rawCallLook = genericPat
        ? p.choice(p.seq(p.span(cs.ws), "("), genericPat)
        : p.seq(p.span(cs.ws), "(");
      const rawValueRules = (tr?: Trans): readonly SyntaxRule[] =>
        rawIdent
          ? [
              rule(p.seq(rawIdent.emit("func"), p.look(rawCallLook)), tr ? { trans: tr } : undefined),
              rule(rawIdent, tr ? { trans: tr } : undefined),
            ]
          : [];

      // `root` is declared first so it is always mode 0 (startMode).
      const root = g.mode("root");
      const afterDotMode = spec.afterDot ?? "member";
      const afterDotPrefixRules: SyntaxRule[] = [
        ...rawValueRules(g.pop()),
        ...(spec.afterDotKeywords
          ? [
              ident({
                start: startSet,
                cont: contSet,
                table: words({ foldCase: spec.words.foldCase, kwd: spec.afterDotKeywords }),
                requireTableHit: true,
                trans: g.pop(),
              }),
            ]
          : []),
        ...(spec.dotLeadingNumber === false
          ? [rule(p.span(cs.digit, { min: 1 }).emit("num"), { trans: g.pop() })]
          : []),
      ];
      const afterDot =
        afterDotMode !== false
          ? g.afterDot({
              start: startSet,
              cont: contSet,
              skipSpaces: afterDotMode === "member",
              prefixRules: afterDotPrefixRules.length > 0 ? afterDotPrefixRules : undefined,
              checks: afterDotChecks,
            })
          : undefined;
      const typeAfterWords = (spec.words.typeAfter ?? "").split(/\s+/).filter(Boolean);
      const typeExpect =
        typeAfterWords.length > 0 || spec.words.typeAfterArrow
          ? g.expectIdent("typeExpect", {
              start: startSet,
              cont: contSet,
              table: mainTable,
              fallback: "type",
              prefixRules: rawIdent ? [rule(rawIdent.emit("type"), { trans: g.pop() })] : undefined,
              wordTrans:
                typeAfterWords.length > 0
                  ? typeAfterWords.map((word) => ({ word, trans: g.stay() }))
                  : undefined,
            })
          : undefined;
      const funcAfterWords = (spec.words.funcAfter ?? "").split(/\s+/).filter(Boolean);
      const funcExpect =
        funcAfterWords.length > 0
          ? g.expectIdent("funcExpect", {
              start: startSet,
              cont: contSet,
              fallback: "func",
              prefixRules: rawIdent ? [rule(rawIdent.emit("func"), { trans: g.pop() })] : undefined,
            })
          : undefined;
      const varAfterWords = (spec.words.varAfter ?? "").split(/\s+/).filter(Boolean);
      const varExpect =
        varAfterWords.length > 0
          ? g.expectIdent("varExpect", {
              start: startSet,
              cont: contSet,
              fallback: "plain",
              prefixRules: rawIdent ? [rule(rawIdent, { trans: g.pop() })] : undefined,
            })
          : undefined;

      const parenInterp = interpOpen === "\\(" || interpOpen === "$(";
      const interpPair = interpOpen
        ? interpExprPair(g, {
            open: parenInterp ? "(" : "{",
            close: parenInterp ? ")" : "}",
            formatSpec: interpOpen === "{" && interpFormatSpec,
          })
        : undefined;
      const interpExprMode = interpPair?.outer;

      const deferred: Array<{
        mode: ModeBuilder;
        prefix?: readonly SyntaxRule[];
        beforePunct?: readonly SyntaxRule[];
      }> = [];
      const ctx: CodeContext = {
        root,
        afterDot,
        interpExpr: interpExprMode,
        start: startSet,
        cont: contSet,
        inheritRoot(mode, opts) {
          deferred.push({ mode, prefix: opts?.prefix, beforePunct: opts?.beforePunct });
        },
      };

      const headRules: SyntaxRule[] =
        spec.dotLeadingNumber === false
          ? []
          : [number({ dotLeading: true, suffix: spec.numberSuffix })];

      if (spec.rules) {
        const extra = typeof spec.rules === "function" ? spec.rules(g, ctx) : spec.rules;
        headRules.push(...extra);
      }

      if (rawIdent) {
        headRules.push(...rawValueRules());
      }

      if (spec.sigils?.prefixes) {
        for (let i = 0; i < spec.sigils.prefixes.length; i++) {
          headRules.push(
            sigilIdent(spec.sigils.prefixes[i]!, {
              cont: spec.sigils.cont ?? cs.identCont,
              emit: "var",
            }),
          );
        }
      }

      if (spec.comments?.block) {
        headRules.push(
          blockComment(spec.comments.block[0], spec.comments.block[1], {
            nested: spec.comments.nested,
          }),
        );
      }

      const lineCommentRules: readonly SyntaxRule[] = spec.comments?.line
        ? [lineComment(spec.comments.line)]
        : [];

      const tailRules: SyntaxRule[] = [];
      let interpIdx = 0;
      for (const s of spec.strings ?? []) {
        const strEsc = s.escape ?? esc.none;
        const pfx = normalizePrefix(s.prefix);
        const delim = s.triple ? s.quote + s.quote + s.quote : s.quote;
        if (s.interp || s.escLits?.length || s.extraRules) {
          const open =
            s.interp === undefined
              ? undefined
              : typeof s.interp === "string"
                ? s.interp
                : s.interp.open;
          const bareDollar =
            typeof s.interp === "object" ? s.interp.bareDollar : undefined;
          const extraRules =
            typeof s.extraRules === "function"
              ? s.extraRules(g, { interpExpr: interpExprMode })
              : s.extraRules;
          const modeName = `interpStr_${interpIdx++}`;
          const strMode = g.interpString(modeName, {
            close: delim,
            multiline: s.triple || s.multiline,
            exprOpener: open,
            exprMode: open ? interpExprMode : undefined,
            bareDollarIdent: bareDollar,
            escape: strEsc,
            escLits: s.escLits,
            extraRules,
          });
          if (pfx) {
            tailRules.push(
              lit(
                pfx.texts.map((t) => t + delim),
                "str",
                { foldCase: pfx.fold, trans: g.push(strMode) },
              ),
            );
          } else {
            tailRules.push(lit(delim, "str", { trans: g.push(strMode) }));
          }
        } else if (pfx) {
          for (const text of pfx.texts) {
            tailRules.push(
              string(s.quote, {
                prefix: pfx.fold ? { text, fold: true } : text,
                escape: strEsc,
                triple: s.triple,
                multiline: s.triple || s.multiline,
              }),
            );
          }
        } else {
          tailRules.push(
            string(s.quote, {
              escape: strEsc,
              triple: s.triple,
              multiline: s.triple || s.multiline,
            }),
          );
        }
      }

      if (spec.words.typeAfterArrow && typeExpect) {
        tailRules.push(
          lit("->", "oper", {
            prevIn: spec.words.typeAfterArrow === "spaced" ? cs.ws : undefined,
            trans: g.push(typeExpect),
          }),
        );
      }

      tailRules.push(
        lit(["...", ".."], "punct"),
        afterDot ? lit(".", "punct", { trans: g.push(afterDot) }) : lit(".", "punct"),
      );

      const wordTrans: SyntaxWordTrans[] = [
        ...(typeExpect
          ? typeAfterWords.map((word) => ({ word, trans: g.push(typeExpect) }))
          : []),
        ...(funcExpect
          ? funcAfterWords.map((word) => ({ word, trans: g.push(funcExpect) }))
          : []),
        ...(varExpect
          ? varAfterWords.map((word) => ({ word, trans: g.push(varExpect) }))
          : []),
      ];

      tailRules.push(
        ident({
          start: startSet,
          cont: contSet,
          table: mainTable,
          callParen: true,
          checks: rootChecks,
          wordTrans: wordTrans.length > 0 ? wordTrans : undefined,
          fallback: "plain",
        }),
        number({ suffix: spec.numberSuffix }),
      );

      const punctOperRules: readonly SyntaxRule[] = [
        lit(CODE_PUNCT, "punct"),
        lit(CODE_OPER, "oper"),
      ];
      const rootRules: readonly SyntaxRule[] = [
        ...headRules,
        ...lineCommentRules,
        ...tailRules,
        ...punctOperRules,
      ];
      root.skipSpaces().rules(...rootRules);
      if (interpPair) {
        const exprBody: readonly SyntaxRule[] = [
          ...headRules,
          ...(interpNoLineComments ? [] : lineCommentRules),
          ...tailRules,
        ];
        interpPair.outer.rules(...exprBody, ...interpPair.outerPrefix, ...punctOperRules);
        interpPair.nested.rules(...exprBody, ...interpPair.nestedPrefix, ...punctOperRules);
      }

      const rootBody: readonly SyntaxRule[] = [
        ...headRules,
        ...lineCommentRules,
        ...tailRules,
      ];
      for (const { mode, prefix, beforePunct } of deferred) {
        mode.rules(
          ...(prefix ?? []),
          ...rootBody,
          ...(beforePunct ?? []),
          ...punctOperRules,
        );
      }
    },
  );
}
