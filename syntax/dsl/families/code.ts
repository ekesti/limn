import type { TokenKey } from "../../schema.ts";
import { defineLang, type GrammarBuilder, type ModeBuilder } from "../builder.ts";
import { type CharSet, cs } from "../charset.ts";
import { type CodeContext, docCommentRule, softDemoteCheck } from "../constructs.ts";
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
import { type WordTable, words } from "../words.ts";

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
    /** Highlights UpperCamelCase fallback identifiers (`[A-Z]` with at least one `[a-z]`) as `"type"`. */
    readonly camelType?: boolean;
    readonly genericCall?: "<>" | "[]";
    /** Generic type parameter/argument delimiters (defaults to `genericCall` when set). */
    readonly typeParams?: "<>" | "[]";
    /** Parameter-list type annotations (`"colon"` for `x: T`, `"colon-return"` also highlights `): Ret`, `"colon-bare-return"` highlights `) Ret`). */
    readonly paramTypes?: "colon" | "colon-return" | "colon-bare-return";
    readonly typeAfter?: string;
    /** Keywords followed by a comma-separated list of types (e.g. `implements`, `throws`). */
    readonly typeListAfter?: string;
    /** Keywords starting a type alias (`type Name<T> = Type`). */
    readonly typeAliasAfter?: string;
    readonly typeAfterArrow?: boolean | "spaced";
    /** Qualified path separator inside type expressions (`"::"` for `pkg::Item`, `"."` for `pkg.Item`, `"\\"` for PHP). */
    readonly typePathSep?: "::" | "." | "\\";
    /** Binary type operators that continue `typeExpect` (e.g. `["|"]` for `Foo | Bar`). */
    readonly typeBinOps?: readonly string[];
    /** Compound type group delimiters inside `typeExpect` (`"("` for tuples, `"["` for `[Item]`/`[K: V]`). */
    readonly typeGroupOpen?: readonly ("(" | "[")[];
    /** Allows array-length bracket prefixes like `[4]Item` or `[N:0]Item` inside `typeExpect`. */
    readonly typeBracketPrefix?: boolean;
    /** Keywords that act as type prefix modifiers inside `typeExpect` (e.g. `mut const dyn impl`). */
    readonly typeModifiers?: string;
    /** Extra prefix rules that stay inside `typeExpect` (e.g. `&`, `*`, lifetimes). */
    readonly typePrefixRules?: readonly SyntaxRule[];
    /** Extra rules allowed inside `typeParams` (e.g. char literals, lifetimes). */
    readonly typeParamRules?: readonly SyntaxRule[];
    readonly funcAfter?: string;
    readonly varAfter?: string;
    /** Enables optional `: Type` annotation immediately after `varAfter` identifier (`let x: Foo`). */
    readonly varTyped?: boolean;
    /** Modifiers skipped between `varAfter` and the variable name (e.g. `mut`). */
    readonly varModifiers?: string;
    /** Extra word checks on `rootIdent`; when given a function, receives `baseTable` (hard keywords/types/constants). */
    readonly checks?:
      | readonly SyntaxWordCheck[]
      | ((baseTable: WordTable) => readonly SyntaxWordCheck[]);
    readonly callChecks?: readonly SyntaxWordCheck[];
  };
  readonly afterDot?: "member" | "noSpace" | false;
  readonly afterDotKeywords?: string;
  readonly dotLeadingNumber?: boolean;
  readonly comments?: {
    readonly line?: string | readonly string[];
    readonly block?: readonly [string, string];
    readonly nested?: boolean;
    readonly doc?: "doc-comment" | "doc-javadoc" | "doc-phpdoc" | "doc-doxygen";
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
      const specChecks =
        typeof spec.words.checks === "function"
          ? spec.words.checks(baseTable)
          : spec.words.checks;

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
      const docComment = spec.comments?.doc
        ? docCommentRule(g, spec.comments.doc)
        : undefined;
      const expectComments: SyntaxRule[] = [
        ...(docComment ? [docComment] : []),
        ...(spec.comments?.block
          ? [
              blockComment(spec.comments.block[0], spec.comments.block[1], {
                nested: spec.comments.nested,
              }),
            ]
          : []),
        ...(spec.comments?.line ? [lineComment(spec.comments.line)] : []),
      ];

      const typeAfterWords = (spec.words.typeAfter ?? "").split(/\s+/).filter(Boolean);
      const typeListWords = (spec.words.typeListAfter ?? "").split(/\s+/).filter(Boolean);
      const typeAliasWords = (spec.words.typeAliasAfter ?? "").split(/\s+/).filter(Boolean);
      const typeModifierWords = (spec.words.typeModifiers ?? "").split(/\s+/).filter(Boolean);
      const typeStayWords = [...new Set([...typeAfterWords, ...typeListWords, ...typeModifierWords])];
      const funcAfterWords = (spec.words.funcAfter ?? "").split(/\s+/).filter(Boolean);
      const varAfterWords = (spec.words.varAfter ?? "").split(/\s+/).filter(Boolean);
      const varModifierWords = (spec.words.varModifiers ?? "").split(/\s+/).filter(Boolean);
      const needTypeExpect =
        typeAfterWords.length > 0 ||
        typeListWords.length > 0 ||
        typeAliasWords.length > 0 ||
        Boolean(spec.words.typeAfterArrow) ||
        Boolean(spec.words.paramTypes) ||
        Boolean(spec.words.varTyped);

      const typeParamDelims =
        spec.words.typeParams ??
        (needTypeExpect || funcAfterWords.length > 0 ? spec.words.genericCall : undefined);
      const tpOpen = typeParamDelims === "<>" ? "<" : typeParamDelims === "[]" ? "[" : undefined;
      const tpClose = typeParamDelims === "<>" ? ">" : typeParamDelims === "[]" ? "]" : undefined;
      const tpKind = typeParamDelims === "<>" ? "oper" : "punct";

      const varColon =
        varAfterWords.length > 0 && spec.words.varTyped && needTypeExpect
          ? g.mode("varColon")
          : undefined;
      const varExpect = varAfterWords.length > 0 ? g.mode("varExpect") : undefined;

      const makeDelimType = (
        name: string,
        open: string,
        close: string,
        kind: "oper" | "punct",
        opts?: { readonly extra?: readonly SyntaxRule[]; readonly onVar?: boolean },
      ) =>
        g
          .mode(name)
          .skipSpaces()
          .onNewline(g.stay())
          .onDefault(g.popReconsume())
          .rules(
            ...expectComments,
            ...(open === "<" ? [lit(["<<", "->", "=>", "<=", ">="], "oper")] : []),
            lit(close, kind, { trans: g.pop() }),
            lit(open, kind, { trans: g.push(name) }),
            ...(opts?.extra ?? []),
            ...(rawIdent ? [rule(rawIdent.emit("type"))] : []),
            number({ suffix: spec.numberSuffix }),
            identRule({ start: startSet, cont: contSet, table: mainTable, fallback: "type" })
              .onWords(
                opts?.onVar && varExpect ? varAfterWords : [],
                opts?.onVar && varExpect ? g.push(varExpect) : g.stay(),
              )
              .toRule(),
            lit(CODE_PUNCT, "punct"),
            lit(CODE_OPER, "oper"),
          );

      const typeParams =
        tpOpen && tpClose
          ? makeDelimType("typeParams", tpOpen, tpClose, tpKind, {
              extra: spec.words.typeParamRules,
              onVar: true,
            })
          : undefined;

      const hasTypeContinue =
        Boolean(typeParams && tpOpen) ||
        Boolean(spec.words.typePathSep) ||
        Boolean(spec.words.typeBinOps?.length);

      const typeExpect = needTypeExpect ? g.mode("typeExpect") : undefined;
      const typeAfterParams = needTypeExpect && hasTypeContinue ? g.mode("typeAfterParams") : undefined;

      const groupExtra: SyntaxRule[] = [
        ...(typeParams && tpOpen ? [lit(tpOpen, tpKind, { trans: g.push(typeParams) })] : []),
        ...(spec.words.typePrefixRules ?? []),
      ];
      const typeGroupParen =
        needTypeExpect && spec.words.typeGroupOpen?.includes("(")
          ? makeDelimType("typeGroupParen", "(", ")", "punct", { extra: groupExtra })
          : undefined;
      const typeGroupBracket =
        needTypeExpect && spec.words.typeGroupOpen?.includes("[")
          ? makeDelimType("typeGroupBracket", "[", "]", "punct", { extra: groupExtra })
          : undefined;
      const typeBracketLen =
        needTypeExpect && spec.words.typeBracketPrefix
          ? g
              .mode("typeBracketLen")
              .skipSpaces()
              .onDefault(g.popReconsume())
              .rules(
                ...expectComments,
                lit("]", "punct", { trans: g.pop() }),
                lit("[", "punct", { trans: g.push("typeBracketLen") }),
                number({ suffix: spec.numberSuffix }),
                identRule({ start: startSet, cont: contSet, table: mainTable, fallback: "var" }).toRule(),
                lit(CODE_PUNCT, "punct"),
                lit(CODE_OPER, "oper"),
              )
          : undefined;

      const wireTypeExpect = (
        expectMode: ModeBuilder,
        afterMode: ModeBuilder | undefined,
        opts: { readonly withGroups: boolean; readonly listComma?: boolean },
      ) => {
        if (afterMode) {
          afterMode
            .skipSpaces()
            .onNewline(g.pop())
            .onDefault(g.popReconsume())
            .rules(
              ...expectComments,
              // Type operators run before the type-parameter opener so languages can
              // share a lead byte with it (`typeBinOps: ["<:"]` next to `genericCall: "<>"`).
              ...(opts.listComma
                ? [lit(",", "punct", { trans: g.to(expectMode) })]
                : spec.words.typeBinOps?.length
                  ? [lit(spec.words.typeBinOps, "oper", { trans: g.to(expectMode) })]
                  : []),
              ...(typeParams && tpOpen ? [lit(tpOpen, tpKind, { trans: g.push(typeParams) })] : []),
              ...(spec.words.typePathSep
                ? [lit(spec.words.typePathSep, "punct", { trans: g.to(expectMode) })]
                : []),
            );
        }
        const done = afterMode ? g.to(afterMode) : g.pop();
        const groupTrans = (m: ModeRef) => (afterMode ? g.push(m, { returnTo: afterMode }) : g.to(m));
        expectMode
          .skipSpaces()
          .onNewline(g.pop())
          .onDefault(g.popReconsume())
          .rules(
            ...expectComments,
            ...(opts.withGroups && typeBracketLen
              ? [lit("[", "punct", { trans: g.push(typeBracketLen) })]
              : []),
            ...(opts.withGroups && typeGroupBracket
              ? [lit("[", "punct", { trans: groupTrans(typeGroupBracket) })]
              : []),
            ...(opts.withGroups && typeGroupParen
              ? [lit("(", "punct", { trans: groupTrans(typeGroupParen) })]
              : []),
            ...(opts.withGroups &&
            typeParams &&
            tpOpen &&
            (tpOpen !== "[" || (!typeBracketLen && !typeGroupBracket))
              ? [lit(tpOpen, tpKind, { trans: g.push(typeParams) })]
              : []),
            ...(spec.words.typePrefixRules ?? []),
            ...(rawIdent ? [rule(rawIdent.emit("type"), { trans: done })] : []),
            identRule({ start: startSet, cont: contSet, table: mainTable, fallback: "type" })
              .onWords(typeStayWords, g.stay())
              .trans(done)
              .toRule(),
          );
      };

      if (typeExpect) wireTypeExpect(typeExpect, typeAfterParams, { withGroups: true });

      const typeListExpect = typeListWords.length > 0 && typeExpect ? g.mode("typeListExpect") : undefined;
      if (typeListExpect) {
        wireTypeExpect(typeListExpect, g.mode("typeListAfter"), {
          withGroups: false,
          listComma: true,
        });
      }

      if (varColon && typeExpect) {
        varColon
          .skipSpaces()
          .onNewline(g.pop())
          .onDefault(g.popReconsume())
          .rules(
            ...expectComments,
            rule(p.seq(p.lit(":").emit("punct"), p.notLook(p.char(cs.of(":=")))), {
              trans: g.to(typeExpect),
            }),
          );
      }
      if (varExpect) {
        const varDone = varColon ? g.to(varColon) : g.pop();
        const hasVarTable = varModifierWords.length > 0 || Boolean(spec.words.constants);
        let varIdent = identRule({
          start: startSet,
          cont: contSet,
          table: hasVarTable
            ? words({
                foldCase: spec.words.foldCase,
                kwd: spec.words.varModifiers,
                const: spec.words.constants,
              })
            : undefined,
          camelType: spec.words.camelType,
          fallback: "var",
        }).onFallback("(", "type");
        if (varModifierWords.length > 0) varIdent = varIdent.onWords(varModifierWords, g.stay());
        if (spec.words.constants) varIdent = varIdent.onKind("const", g.pop());
        varIdent = varIdent.trans(varDone);

        varExpect
          .skipSpaces()
          .onNewline(g.pop())
          .onDefault(g.popReconsume())
          .rules(
            ...expectComments,
            ...(rawIdent ? [rule(rawIdent.emit("var"), { trans: varDone })] : []),
            ...(spec.words.typePathSep && spec.words.types
              ? [
                  rule(
                    p.seq(
                      p.seq(p.char(startSet), p.span(contSet)).classify(mainTable, "plain", {
                        requireHit: true,
                      }),
                      p.look(spec.words.typePathSep),
                    ),
                    { trans: g.pop() },
                  ),
                ]
              : []),
            varIdent.toRule(),
          );
      }

      const returnColon =
        spec.words.paramTypes === "colon-return" && typeExpect
          ? g.expect("returnColon", ...expectComments, lit(":", "punct", { trans: g.to(typeExpect) }))
          : undefined;

      const fnParams =
        spec.words.paramTypes && typeExpect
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

      const fnAfterClose =
        returnColon ??
        (spec.words.paramTypes === "colon-bare-return" ? typeExpect : undefined);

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
                        trans: fnAfterClose
                          ? g.push(fnParams.outer, { returnTo: fnAfterClose })
                          : g.to(fnParams.outer),
                      }),
                    ]
                  : []),
              )
          : undefined;

      const funcMatchTrans = funcAfterName ? g.to(funcAfterName) : g.pop();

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
      const wordKey = (w: string) => (spec.words.foldCase ? w.toLowerCase() : w);
      const customWordTrans = new Map<string, { readonly word: string; readonly trans: Trans }>();
      const extraChecks: WordCheckInput[] = [];
      let cachedNonTypeTable: WordTable | undefined;
      const ctx: CodeContext = {
        root,
        afterDot,
        interpExpr: primaryInterpExpr,
        typeParams,
        typeExpect,
        typeListExpect,
        typeGroupParen,
        typeGroupBracket,
        fnParams: fnParams?.outer,
        funcAfterName,
        docComment,
        start: startSet,
        cont: contSet,
        table: mainTable,
        inheritRoot(mode, opts) {
          deferred.push({ mode, prefix: opts?.prefix, beforePunct: opts?.beforePunct });
        },
        onWord(word, tr) {
          const list = typeof word === "string" ? [word] : word;
          for (const w of list) customWordTrans.set(wordKey(w), { word: w, trans: tr });
        },
        addCheck(...checks) {
          extraChecks.push(...checks);
        },
        nonTypeTable() {
          return (cachedNonTypeTable ??= words({
            foldCase: spec.words.foldCase,
            kwd:
              [spec.words.keywords, spec.words.softKeywords].filter(Boolean).join(" ") ||
              undefined,
            const: spec.words.constants,
          }));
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

      if (docComment) {
        headRules.push(docComment);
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

      const filterCustom = (ws: readonly string[]) =>
        ws.filter((w) => !customWordTrans.has(wordKey(w)));
      const activeTypeAfter = filterCustom(typeAfterWords);
      const activeTypeList = filterCustom(typeListWords);
      const activeTypeAlias = filterCustom(typeAliasWords);
      const activeFuncAfter = filterCustom(funcAfterWords);
      const activeVarAfter = filterCustom(varAfterWords);

      const typeAliasTail =
        activeTypeAlias.length > 0 && typeExpect
          ? g.expect(
              "typeAliasTail",
              ...expectComments,
              ...(typeParams && tpOpen ? [lit(tpOpen, tpKind, { trans: g.push(typeParams) })] : []),
              lit("=", "oper", { trans: g.to(typeExpect) }),
            )
          : undefined;
      const typeAliasExpect =
        activeTypeAlias.length > 0 && typeAliasTail
          ? g.expect(
              "typeAliasExpect",
              ...expectComments,
              ...(rawIdent ? [rule(rawIdent.emit("type"), { trans: g.to(typeAliasTail) })] : []),
              identRule({ start: startSet, cont: contSet, table: mainTable, fallback: "type" })
                .onWords(typeStayWords, g.stay())
                .trans(g.to(typeAliasTail))
                .toRule(),
            )
          : undefined;
      const funcExpect =
        activeFuncAfter.length > 0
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

      const rootChecks: readonly WordCheckInput[] | undefined =
        softChecks?.length || specChecks?.length || extraChecks.length || afterDotChecks?.length
          ? [
              ...(softChecks ?? []),
              ...(specChecks ?? []),
              ...extraChecks,
              ...(afterDotChecks ?? []),
            ]
          : undefined;

      let rootIdent = identRule({
        start: startSet,
        cont: contSet,
        table: mainTable,
        callParen: true,
        camelType: spec.words.camelType,
        checks: rootChecks,
        fallback: "var",
      });
      if (typeExpect) rootIdent = rootIdent.onWords(activeTypeAfter, g.push(typeExpect));
      if (typeListExpect) rootIdent = rootIdent.onWords(activeTypeList, g.push(typeListExpect));
      if (typeAliasExpect) rootIdent = rootIdent.onWords(activeTypeAlias, g.push(typeAliasExpect));
      if (funcExpect) rootIdent = rootIdent.onWords(activeFuncAfter, g.push(funcExpect));
      if (varExpect) rootIdent = rootIdent.onWords(activeVarAfter, g.push(varExpect));
      for (const { word, trans } of customWordTrans.values()) {
        rootIdent = rootIdent.onWord(word, trans);
      }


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
