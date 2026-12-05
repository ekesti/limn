import type { TokenKey } from "../../../tools/compiler/ir.ts";
import { defineLang, type GrammarBuilder, type ModeBuilder } from "../builder.ts";
import { type CharSet, cs } from "../charset.ts";
import { type CodeContext, softDemoteCheck } from "../constructs.ts";
import { esc, type EscapeSpec } from "../escape.ts";
import { interpExprKey, interpExprPair, type InterpSpec } from "../interp.ts";
import { sigilIdent } from "../helpers.ts";
import { p, type PatInput, type Pattern } from "../pattern.ts";
import {
  blockComment,
  CODE_OPER,
  ident,
  identRule,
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
  type WordCheckInput,
  type Trans,
} from "../rules.ts";
import { skip } from "../skip.ts";
import { words } from "../words.ts";

const CODE_PUNCT = ["{", "}", "(", ")", "[", "]", ",", ";", ":"] as const;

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
  readonly interp?: InterpSpec;
  readonly extraRules?:
    | readonly SyntaxRule[]
    | ((g: GrammarBuilder, ctx: { readonly interpExpr?: ModeRef }) => readonly SyntaxRule[]);
}

interface StringSpecData {
  readonly quotes: readonly string[];
  readonly prefix?: { readonly texts: readonly string[]; readonly fold?: boolean };
  readonly escape?: EscapeSpec;
  readonly escLits?: readonly string[];
  readonly multiline?: boolean;
  readonly tripleMode?: "single" | "triple" | "both";
  readonly interp?: InterpSpec;
  readonly extraRules?: CodeStringSpec["extraRules"];
}

/** Immutable builder for `codeLang` string specs with quote/triple expansion and derivation. */
export class StringSpecBuilder {
  private readonly _d: StringSpecData;

  constructor(data: StringSpecData) {
    this._d = data;
  }

  private with(patch: Partial<StringSpecData>): StringSpecBuilder {
    return new StringSpecBuilder({ ...this._d, ...patch });
  }

  /** Replaces the quote character(s) (e.g. `.quotes('"', "'")`). */
  quotes(...quotes: readonly string[]): StringSpecBuilder {
    return this.with({ quotes });
  }

  /** Sets string prefix(es) with optional case-folding. */
  prefix(
    text: string | readonly string[],
    opts?: { readonly fold?: boolean },
  ): StringSpecBuilder {
    return this.with({
      prefix: {
        texts: typeof text === "string" ? [text] : text,
        fold: opts?.fold,
      },
    });
  }

  /** Sets the escape specification. */
  escape(spec: EscapeSpec): StringSpecBuilder {
    return this.with({ escape: spec });
  }

  /** Sets literal escape sequences inside an interpolated/mode string (e.g. `.escLits("{{", "}}")`). */
  escLits(...lits: readonly string[]): StringSpecBuilder {
    return this.with({ escLits: lits });
  }

  /** Allows unescaped newlines in single-quoted forms (triple-quoted forms are always multiline). */
  multiline(enabled = true): StringSpecBuilder {
    return this.with({ multiline: enabled });
  }

  /** Matches only triple-quoted forms (`"""..."""`). */
  triple(): StringSpecBuilder {
    return this.with({ tripleMode: "triple" });
  }

  /** Matches both triple-quoted (first, to avoid shadowing) and single-quoted forms. */
  withTriple(): StringSpecBuilder {
    return this.with({ tripleMode: "both" });
  }

  /** Sets string interpolation specification (from `interp.*`). */
  interp(spec: InterpSpec): StringSpecBuilder {
    return this.with({ interp: spec });
  }

  /** Attaches additional rules inside the generated string mode. */
  extraRules(rules: CodeStringSpec["extraRules"]): StringSpecBuilder {
    return this.with({ extraRules: rules });
  }

  /** Expands this builder into concrete `CodeStringSpec` entries (triples before singles). */
  variants(opts?: {
    readonly quotes?: readonly string[];
    readonly triple?: boolean;
  }): readonly CodeStringSpec[] {
    const quotes = opts?.quotes ?? this._d.quotes;
    if (quotes.length === 0) {
      throw new Error("strSpec requires at least one quote character");
    }
    const mode = opts?.triple ? "both" : (this._d.tripleMode ?? "single");
    const triples: readonly boolean[] =
      mode === "both" ? [true, false] : mode === "triple" ? [true] : [false];

    const prefix = this._d.prefix
      ? this._d.prefix.fold
        ? { text: this._d.prefix.texts, fold: true }
        : this._d.prefix.texts
      : undefined;

    const out: CodeStringSpec[] = [];
    for (const triple of triples) {
      for (const quote of quotes) {
        out.push({
          quote,
          prefix,
          escape: this._d.escape,
          escLits: this._d.escLits,
          multiline: this._d.multiline,
          triple: triple || undefined,
          interp: this._d.interp,
          extraRules: this._d.extraRules,
        });
      }
    }
    return out;
  }
}

/** Creates an immutable `codeLang` string specification builder. */
export function strSpec(...quotes: readonly string[]): StringSpecBuilder {
  return new StringSpecBuilder({ quotes });
}

export type CodeStringEntry =
  | CodeStringSpec
  | StringSpecBuilder
  | readonly CodeStringSpec[];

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
    /** Generic type parameter/argument delimiters (defaults to `genericCall` when set). */
    readonly typeParams?: "<>" | "[]";
    /** Parameter-list type annotations after `funcAfter` (`"colon"` for `x: T`, `"colon-return"` also highlights `): Ret`). */
    readonly paramTypes?: "colon" | "colon-return";
    readonly typeAfter?: string;
    readonly typeAfterArrow?: boolean | "spaced";
    /** Keywords that act as type prefix modifiers inside `typeExpect` (e.g. `mut const dyn impl`). */
    readonly typeModifiers?: string;
    /** Extra prefix rules that stay inside `typeExpect` (e.g. `&`, `*`, lifetimes). */
    readonly typePrefixRules?: readonly SyntaxRule[];
    /** Extra rules allowed inside `typeParams` (e.g. char literals, lifetimes). */
    readonly typeParamRules?: readonly SyntaxRule[];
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
  readonly strings?: readonly CodeStringEntry[];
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

function genericCallPat(kind: "<>" | "[]", comments: CodeLangInput["comments"]) {
  let callSkip = skip().quote('"', { multiline: true }).pat(charLitSkip).comments(comments);
  if (kind === "<>") callSkip = callSkip.pat("->");
  const open = kind === "<>" ? "<" : "[";
  const close = kind === "<>" ? ">" : "]";
  const rejectNext = cs.allWs.union(kind === "<>" ? "=" : "]");
  return p.limit(
    128,
    p.seq(
      ...(kind === "<>" ? [p.opt("::")] : []),
      open,
      p.notLook(p.char(rejectNext)),
      p.balanced(open, close, {
        skip: callSkip,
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
  const baseTable = words({
    foldCase: spec.words.foldCase,
    kwd: spec.words.keywords,
    type: spec.words.types,
    const: spec.words.constants,
  });
  const hardTable = spec.words.softKeywords ? baseTable : undefined;
  const mainTable = spec.words.softKeywords
    ? baseTable.add({ kwd: spec.words.softKeywords })
    : baseTable;

  const startSet = spec.words.start ?? cs.identStart;
  const contSet = spec.words.cont ?? cs.identCont;

  const stringSpecs: CodeStringSpec[] = [];
  for (const entry of spec.strings ?? []) {
    if (entry instanceof StringSpecBuilder) stringSpecs.push(...entry.variants());
    else if (Array.isArray(entry)) stringSpecs.push(...entry);
    else stringSpecs.push(entry as CodeStringSpec);
  }

  return defineLang(
    {
      name: spec.name,
      aliases: spec.aliases,
      group: spec.group,
      extensions: spec.extensions,
      filenames: spec.filenames,
      internal: spec.internal,
    },
    (g) => {
      const genericPat = spec.words.genericCall
        ? genericCallPat(spec.words.genericCall, spec.comments)
        : undefined;
      const genericChecks: readonly SyntaxWordCheck[] | undefined = genericPat
        ? [{ when: "onFallback", match: genericPat, emit: "func" }]
        : undefined;
      const softChecks: readonly WordCheckInput[] | undefined = hardTable
        ? ((): readonly WordCheckInput[] => {
            const keep = new Set((spec.words.softKeywordKeepBefore ?? "").split(""));
            const keepEol = keep.has("\n");
            const chars = [...CODE_SOFT_DEMOTE_CHARS]
              .filter((c) => !keep.has(c) && (!keepEol || (c !== "\r" && c !== "\n")))
              .join("");
            return [
              softDemoteCheck(chars, {
                keepEol,
                allowUnary: true,
                skipTable: hardTable,
                blockComment: spec.comments?.block,
                lineComment: spec.comments?.line,
              }),
            ];
          })()
        : undefined;
      const afterDotChecks =
        spec.words.callChecks?.length || genericChecks?.length
          ? [...(spec.words.callChecks ?? []), ...(genericChecks ?? [])]
          : undefined;
      const rootChecks: readonly WordCheckInput[] | undefined =
        softChecks?.length || spec.words.checks?.length || afterDotChecks?.length
          ? [...(softChecks ?? []), ...(spec.words.checks ?? []), ...(afterDotChecks ?? [])]
          : undefined;

      const rawIdent = spec.words.rawIdent;
      const rawCallLook = genericPat
        ? p.choice(p.seq(p.span(cs.ws), "("), genericPat)
        : p.seq(p.span(cs.ws), "(");
      const rawValueRules = (emit: TokenKey, tr?: Trans): readonly SyntaxRule[] =>
        rawIdent
          ? [
              rule(p.seq(rawIdent.emit("func"), p.look(rawCallLook)), tr ? { trans: tr } : undefined),
              rule(rawIdent.emit(emit), tr ? { trans: tr } : undefined),
            ]
          : [];

      // `root` is declared first so it is always mode 0 (startMode).
      const root = g.mode("root");
      const afterDotMode = spec.afterDot ?? "member";
      const afterDotPrefixRules: SyntaxRule[] = [
        ...rawValueRules("prop", g.pop()),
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
      const expectComments: SyntaxRule[] = [
        ...(spec.comments?.block
          ? [
              blockComment(spec.comments.block[0], spec.comments.block[1], {
                nested: spec.comments.nested,
              }),
            ]
          : []),
        ...(spec.comments?.line ? [lineComment(spec.comments.line)] : []),
      ];

      const varAfterWords = (spec.words.varAfter ?? "").split(/\s+/).filter(Boolean);
      const varExpect =
        varAfterWords.length > 0
          ? g.expectIdent("varExpect", {
              start: startSet,
              cont: contSet,
              fallback: "var",
              prefixRules: [
                ...expectComments,
                ...(rawIdent ? [rule(rawIdent.emit("var"), { trans: g.pop() })] : []),
              ],
            })
          : undefined;

      const typeParamDelims = spec.words.typeParams ?? spec.words.genericCall;
      const tpOpen = typeParamDelims === "<>" ? "<" : typeParamDelims === "[]" ? "[" : undefined;
      const tpClose = typeParamDelims === "<>" ? ">" : typeParamDelims === "[]" ? "]" : undefined;
      const tpKind = typeParamDelims === "<>" ? "oper" : "punct";

      const typeParams =
        tpOpen && tpClose
          ? g
              .mode("typeParams")
              .skipSpaces()
              .onDefault(g.popReconsume())
              .rules(
                ...expectComments,
                ...(tpOpen === "<" ? [lit(["<<", "->", "=>", "<=", ">="], "oper")] : []),
                lit(tpClose, tpKind, { trans: g.pop() }),
                lit(tpOpen, tpKind, { trans: g.push("typeParams") }),
                ...(spec.words.typeParamRules ?? []),
                ...(rawIdent ? [rule(rawIdent.emit("type"))] : []),
                number({ suffix: spec.numberSuffix }),
                identRule({
                  start: startSet,
                  cont: contSet,
                  table: mainTable,
                  fallback: "type",
                })
                  .onWords(varExpect ? varAfterWords : [], varExpect ? g.push(varExpect) : g.stay())
                  .toRule(),
                lit(CODE_PUNCT, "punct"),
                lit(CODE_OPER, "oper"),
              )
          : undefined;

      const typeAfterParams =
        typeParams && tpOpen
          ? g
              .mode("typeAfterParams")
              .skipSpaces()
              .onNewline(g.pop())
              .onDefault(g.popReconsume())
              .rules(...expectComments, lit(tpOpen, tpKind, { trans: g.to(typeParams) }))
          : undefined;

      const typeAfterWords = (spec.words.typeAfter ?? "").split(/\s+/).filter(Boolean);
      const typeModifierWords = (spec.words.typeModifiers ?? "").split(/\s+/).filter(Boolean);
      const typeStayWords = [...new Set([...typeAfterWords, ...typeModifierWords])];
      const needTypeExpect =
        typeAfterWords.length > 0 ||
        Boolean(spec.words.typeAfterArrow) ||
        Boolean(spec.words.paramTypes);
      const typeMatchTrans = typeAfterParams ? g.to(typeAfterParams) : g.pop();
      const typeExpect = needTypeExpect
        ? g
            .mode("typeExpect")
            .skipSpaces()
            .onNewline(g.pop())
            .onDefault(g.popReconsume())
            .rules(
              ...expectComments,
              ...(typeParams && tpOpen
                ? [lit(tpOpen, tpKind, { trans: g.push(typeParams) })]
                : []),
              ...(spec.words.typePrefixRules ?? []),
              ...(rawIdent ? [rule(rawIdent.emit("type"), { trans: typeMatchTrans })] : []),
              identRule({
                start: startSet,
                cont: contSet,
                table: mainTable,
                fallback: "type",
              })
                .onWords(typeStayWords, g.stay())
                .trans(typeMatchTrans)
                .toRule(),
            )
        : undefined;

      const funcAfterWords = (spec.words.funcAfter ?? "").split(/\s+/).filter(Boolean);
      const returnColon =
        spec.words.paramTypes === "colon-return" && typeExpect
          ? g
              .mode("returnColon")
              .skipSpaces()
              .onNewline(g.pop())
              .onDefault(g.popReconsume())
              .rules(...expectComments, lit(":", "punct", { trans: g.to(typeExpect) }))
          : undefined;

      const fnParams =
        spec.words.paramTypes && funcAfterWords.length > 0 && typeExpect
          ? g.delimPair({
              name: "fnParams",
              nestedName: "fnParamsNested",
              open: "(",
              close: ")",
              innerPairs: [
                ["[", "]"],
                ["{", "}"],
              ],
              outerExtra: [
                lit(["::", ":="], "punct"),
                lit(":", "punct", { trans: g.push(typeExpect) }),
              ],
            })
          : undefined;

      const funcAfterName =
        funcAfterWords.length > 0 && (typeParams || fnParams)
          ? g
              .mode("funcAfterName")
              .skipSpaces()
              .onNewline(g.pop())
              .onDefault(g.popReconsume())
              .rules(
                ...expectComments,
                ...(typeParams && tpOpen
                  ? [lit(tpOpen, tpKind, { trans: g.push(typeParams) })]
                  : []),
                ...(fnParams
                  ? [
                      lit("(", "punct", {
                        trans: returnColon
                          ? g.push(fnParams.outer, { returnTo: returnColon })
                          : g.to(fnParams.outer),
                      }),
                    ]
                  : []),
              )
          : undefined;

      const funcMatchTrans = funcAfterName ? g.to(funcAfterName) : g.pop();
      const funcExpect =
        funcAfterWords.length > 0
          ? g
              .mode("funcExpect")
              .skipSpaces()
              .onNewline(g.pop())
              .onDefault(g.popReconsume())
              .rules(
                ...expectComments,
                ...(typeParams && tpOpen
                  ? [lit(tpOpen, tpKind, { trans: g.push(typeParams) })]
                  : []),
                ...(rawIdent ? [rule(rawIdent.emit("func"), { trans: funcMatchTrans })] : []),
                identRule({
                  start: startSet,
                  cont: contSet,
                  fallback: "func",
                })
                  .trans(funcMatchTrans)
                  .toRule(),
              )
          : undefined;

      const interpPairs = new Map<string, ReturnType<typeof interpExprPair>>();
      for (const s of stringSpecs) {
        if (!s.interp) continue;
        const key = interpExprKey(s.interp);
        if (interpPairs.has(key)) continue;
        const suffix = interpPairs.size === 0 ? "" : String(interpPairs.size + 1);
        interpPairs.set(
          key,
          interpExprPair(g, s.interp, {
            outer: `interpExpr${suffix}`,
            nested: `interpNested${suffix}`,
            fmt: `interpExpr${suffix}Fmt`,
          }),
        );
      }
      const primaryInterpExpr = interpPairs.values().next().value?.outer;

      const deferred: Array<{
        mode: ModeBuilder;
        prefix?: readonly SyntaxRule[];
        beforePunct?: readonly SyntaxRule[];
      }> = [];
      const ctx: CodeContext = {
        root,
        afterDot,
        interpExpr: primaryInterpExpr,
        typeParams,
        start: startSet,
        cont: contSet,
        inheritRoot(mode, opts) {
          deferred.push({ mode, prefix: opts?.prefix, beforePunct: opts?.beforePunct });
        },
      };
      if (fnParams) {
        ctx.inheritRoot(fnParams.outer, { beforePunct: fnParams.outerPrefix });
        ctx.inheritRoot(fnParams.nested, { beforePunct: fnParams.nestedPrefix });
      }

      const headRules: SyntaxRule[] =
        spec.dotLeadingNumber === false
          ? []
          : [number({ dotLeading: true, suffix: spec.numberSuffix })];

      if (spec.rules) {
        const extra = typeof spec.rules === "function" ? spec.rules(g, ctx) : spec.rules;
        headRules.push(...extra);
      }

      if (rawIdent) {
        headRules.push(...rawValueRules("var"));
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

      if (spec.comments?.line) {
        headRules.push(lineComment(spec.comments.line));
      }

      const tailRules: SyntaxRule[] = [];
      let interpIdx = 0;
      for (const s of stringSpecs) {
        const strEsc = s.escape ?? esc.none;
        const pfx = normalizePrefix(s.prefix);
        const delim = s.triple ? s.quote + s.quote + s.quote : s.quote;
        if (s.interp || s.escLits?.length || s.extraRules) {
          const exprMode = s.interp ? interpPairs.get(interpExprKey(s.interp))?.outer : undefined;
          const extraRules =
            typeof s.extraRules === "function"
              ? s.extraRules(g, { interpExpr: exprMode ?? primaryInterpExpr })
              : s.extraRules;
          const modeName = `interpStr_${interpIdx++}`;
          const strMode = g.interpString(modeName, {
            close: delim,
            multiline: s.triple || s.multiline,
            exprOpener: s.interp?.open,
            exprMode,
            bareDollarIdent: s.interp?.bareDollar,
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

      let rootIdent = identRule({
        start: startSet,
        cont: contSet,
        table: mainTable,
        callParen: true,
        checks: rootChecks,
        fallback: "var",
      });
      if (typeExpect) rootIdent = rootIdent.onWords(typeAfterWords, g.push(typeExpect));
      if (funcExpect) rootIdent = rootIdent.onWords(funcAfterWords, g.push(funcExpect));
      if (varExpect) rootIdent = rootIdent.onWords(varAfterWords, g.push(varExpect));


      tailRules.push(rootIdent.toRule(), number({ suffix: spec.numberSuffix }));

      const punctOperRules: readonly SyntaxRule[] = [
        lit(CODE_PUNCT, "punct"),
        lit(CODE_OPER, "oper"),
      ];
      const rootBody: readonly SyntaxRule[] = [...headRules, ...tailRules];
      root.skipSpaces().rules(...rootBody, ...punctOperRules);
      for (const pair of interpPairs.values()) {
        pair.outer.rules(...rootBody, ...pair.outerPrefix, ...punctOperRules);
        pair.nested.rules(...rootBody, ...pair.nestedPrefix, ...punctOperRules);
      }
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
