import { defineLang, type GrammarBuilder, type ModeBuilder } from "../builder.ts";
import { type CharSet, cs } from "../charset.ts";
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
  type EscapeMode,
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
  /** Support `:format_spec` at top level of `{...}` interpolation (Python f-strings, C# interpolated strings). */
  readonly formatSpec?: boolean;
  /** Disallow line comments inside interpolation expressions. */
  readonly noLineComments?: boolean;
}

export interface CodeStringSpec {
  readonly quote: string;
  readonly prefix?:
    | string
    | readonly string[]
    | { readonly text: string | readonly string[]; readonly fold?: boolean };
  readonly escape?: EscapeMode | "backslash-single";
  readonly escLits?: readonly string[];
  readonly multiline?: boolean;
  readonly triple?: boolean;
  readonly interp?: InterpOpen | CodeStringInterp;
  readonly extraRules?:
    | readonly SyntaxRule[]
    | ((g: GrammarBuilder, ctx: { readonly interpExpr?: ModeRef }) => readonly SyntaxRule[]);
}

export interface CodeContext {
  readonly root: ModeRef;
  readonly afterDot?: ModeRef;
  readonly interpExpr?: ModeRef;
  readonly start: CharSet;
  readonly cont: CharSet;
  readonly inheritRoot: (mode: ModeBuilder, prefix: readonly SyntaxRule[]) => void;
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
    /** Block delimiters only match when alone on their line (MATLAB `%{` / `%}`). */
    readonly blockLineOnly?: boolean;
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

export interface CPreprocOpts {
  /** Directives whose remaining text on the line is free message text (default: `["error", "warning"]`). */
  readonly textDirectives?: readonly string[];
  /** `#pragma <name>` subdirectives whose remaining text on the line is free text (default: `["mark"]`). */
  readonly textPragmas?: readonly string[];
  /** Whether trailing `\` continues preprocessor directives onto the next line (default: `true`). */
  readonly lineContinuation?: boolean;
}

export function cPreproc(
  g: GrammarBuilder,
  ctx: CodeContext,
  opts?: CPreprocOpts,
): readonly SyntaxRule[] {
  const textDirectives = opts?.textDirectives ?? ["error", "warning"];
  const textPragmas = opts?.textPragmas ?? ["mark"];
  const lineContinuation = opts?.lineContinuation ?? true;

  const ppLine = g.mode("ppLine").skipSpaces().onNewline(g.to(ctx.root));
  const ppInclude = g
    .mode("ppInclude")
    .skipSpaces()
    .onNewline(g.to(ctx.root))
    .onDefault(g.popReconsume());
  ppInclude.rules(
    rule(p.seq("<", p.span(cs.not(">\n")), ">").emit("str"), {
      trans: g.to(ppLine),
    }),
  );
  ctx.inheritRoot(ppLine, lineContinuation ? [lit(["\\\r\n", "\\\n"], "plain")] : []);

  const extraRules: SyntaxRule[] = [];
  if (textDirectives.length > 0 || textPragmas.length > 0) {
    const ppText = g.mode("ppText").defaultKind("plain").onNewline(g.to(ctx.root));
    if (lineContinuation) {
      ppText.rules(lit(["\\\r\n", "\\\n"], "plain"));
    }
    if (textPragmas.length > 0) {
      extraRules.push(
        rule(
          p.seq(
            p.seq("#", p.span(cs.ws), "pragma").emit("kwd"),
            p.span(cs.ws, { min: 1 }),
            p.choice(...textPragmas),
            p.notLook(p.char(cs.identCont)),
          ),
          { atLineStart: true, trans: g.to(ppText) },
        ),
      );
    }
    if (textDirectives.length > 0) {
      extraRules.push(
        rule(
          p
            .seq("#", p.span(cs.ws), p.choice(...textDirectives), p.notLook(p.char(cs.identCont)))
            .emit("kwd"),
          { atLineStart: true, trans: g.to(ppText) },
        ),
      );
    }
  }

  return [
    rule(
      p.seq("#", p.span(cs.ws), "include", p.notLook(p.char(cs.identCont))).emit("kwd"),
      { atLineStart: true, trans: g.push(ppInclude, { returnTo: ppLine }) },
    ),
    ...extraRules,
    rule(
      p.seq("#", p.span(cs.ws), p.char(cs.identStart), p.span(cs.identCont)).emit("kwd"),
      { atLineStart: true, trans: g.to(ppLine) },
    ),
    lit("#", "kwd", { atLineStart: true, trans: g.to(ppLine) }),
  ];
}

export function bracketAttr(
  g: GrammarBuilder,
  ctx: CodeContext,
  openers: readonly string[],
): SyntaxRule {
  const attrHead = g.mode("attrHead");
  const attrPair = g.delimPair({
    name: "attrBody",
    nestedName: "attrNested",
    open: "[",
    close: "]",
  });
  attrHead
    .skipSpaces()
    .onDefault(g.toReconsume(attrPair.outer))
    .rules(
      lit("]", "punct", { trans: g.pop() }),
      lit(["::", "\\"], "punct"),
      rule(
        p
          .seq(p.char(ctx.start), p.span(ctx.cont), p.look(p.choice("::", "\\")))
          .emit("var"),
      ),
      ident({
        start: ctx.start,
        cont: ctx.cont,
        fallback: "var",
        trans: g.to(attrPair.outer),
      }),
    );
  ctx.inheritRoot(attrPair.outer, attrPair.outerPrefix);
  ctx.inheritRoot(attrPair.nested, attrPair.nestedPrefix);
  return lit(openers, "punct", { trans: g.push(attrHead) });
}

const charLitSkip = p.choice(
  p.seq("'", p.look("\\"), p.escape(), "'"),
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
  let interpFormatSpec = false;
  let interpNoLineComments = false;
  for (const s of spec.strings ?? []) {
    if (!s.interp) continue;
    const open = typeof s.interp === "string" ? s.interp : s.interp.open;
    if (interpOpen && interpOpen !== open) {
      throw new Error(`${spec.name}: conflicting interpolation openers ${interpOpen} vs ${open}`);
    }
    interpOpen = open;
    if (typeof s.interp === "object") {
      if (s.interp.formatSpec) interpFormatSpec = true;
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
        ? [
            {
              when: "onFallback",
              match: genericPat,
              emit: "func",
            },
          ]
        : undefined;
      const softChecks: readonly SyntaxWordCheck[] | undefined = hardTable
        ? (() => {
            const keep = new Set((spec.words.softKeywordKeepBefore ?? "").split(""));
            const keepEol = keep.has("\n");
            const chars = [...CODE_SOFT_DEMOTE_CHARS]
              .filter((c) => !keep.has(c) && (!keepEol || (c !== "\r" && c !== "\n")))
              .join("");
            const match = keepEol
              ? p.char(cs.of(chars))
              : p.choice(p.char(cs.of(chars)), p.atEol());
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
      const interpFmt =
        interpOpen === "{" && interpFormatSpec
          ? g.mode("interpFmt").defaultKind("esc").onNewline(g.pop())
          : undefined;
      const interpPair = interpOpen
        ? g.delimPair({
            name: "interpExpr",
            nestedName: "interpNested",
            open: parenInterp ? "(" : "{",
            close: parenInterp ? ")" : "}",
            outerCloseKind: "kwd",
            innerPairs: interpFmt
              ? [
                  ["(", ")"],
                  ["[", "]"],
                ]
              : undefined,
            outerExtra: interpFmt
              ? [
                  rule(p.seq(":", p.notLook(p.char(cs.of("=:")))).emit("punct"), {
                    trans: g.to(interpFmt),
                  }),
                ]
              : undefined,
          })
        : undefined;
      const interpExprMode = interpPair?.outer;
      interpFmt?.rules(
        lit("}", "kwd", { trans: g.pop() }),
        lit("{", "kwd", { trans: g.push(interpExprMode!) }),
      );

      const deferred: Array<{ mode: ModeBuilder; prefix: readonly SyntaxRule[] }> = [];
      const ctx: CodeContext = {
        root,
        afterDot,
        interpExpr: interpExprMode,
        start: startSet,
        cont: contSet,
        inheritRoot(mode, prefix) {
          deferred.push({ mode, prefix });
        },
      };

      const rules: SyntaxRule[] =
        spec.dotLeadingNumber === false
          ? []
          : [number({ dotLeading: true, suffix: spec.numberSuffix })];

      if (spec.rules) {
        const extra = typeof spec.rules === "function" ? spec.rules(g, ctx) : spec.rules;
        rules.push(...extra);
      }

      if (rawIdent) {
        rules.push(...rawValueRules());
      }

      if (spec.sigils?.prefixes) {
        for (let i = 0; i < spec.sigils.prefixes.length; i++) {
          rules.push(
            sigilIdent(spec.sigils.prefixes[i]!, {
              cont: spec.sigils.cont ?? cs.identCont,
              emit: "var",
            }),
          );
        }
      }

      if (spec.comments?.block) {
        const [open, close] = spec.comments.block;
        if (spec.comments.blockLineOnly) {
          const hws = cs.of(" \t\r");
          const blockCmnt = g.mode("blockCmnt").defaultKind("cmnt");
          blockCmnt.rules(
            rule(p.seq("\n", p.span(hws), close, p.span(hws), p.atEol()).emit("cmnt"), {
              trans: g.pop(),
            }),
            ...(spec.comments.nested
              ? [
                  rule(p.seq("\n", p.span(hws), open, p.span(hws), p.atEol()).emit("cmnt"), {
                    trans: g.push(blockCmnt),
                  }),
                ]
              : []),
            lit("\n", "cmnt"),
          );
          rules.push(
            rule(p.seq(open, p.span(hws), p.atEol()).emit("cmnt"), {
              atLineStart: true,
              trans: g.push(blockCmnt),
            }),
          );
        } else {
          rules.push(blockComment(open, close, { nested: spec.comments.nested }));
        }
      }
      if (spec.comments?.line) {
        rules.push(lineComment(spec.comments.line));
      }

      let interpIdx = 0;
      for (const s of spec.strings ?? []) {
        const esc = s.escape ?? "none";
        const pfx = normalizePrefix(s.prefix);
        const delim = s.triple ? s.quote + s.quote + s.quote : s.quote;
        if (s.interp || s.escLits?.length || s.extraRules || esc === "backslash-single") {
          const open =
            s.interp === undefined
              ? undefined
              : typeof s.interp === "string"
                ? s.interp
                : s.interp.open;
          const bareDollar =
            typeof s.interp === "object" ? s.interp.bareDollar : undefined;
          const escLits = [
            ...(esc === "doubled" ? [delim + delim] : []),
            ...(s.escLits ?? []),
          ];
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
            backslashEscapes: esc === "backslash-single" ? "single" : esc === "backslash",
            backslashSkip: esc === "backslash-skip",
            escLits: escLits.length > 0 ? escLits : undefined,
            extraRules,
          });
          if (pfx) {
            rules.push(
              lit(
                pfx.texts.map((t) => t + delim),
                "str",
                { foldCase: pfx.fold, trans: g.push(strMode) },
              ),
            );
          } else {
            rules.push(lit(delim, "str", { trans: g.push(strMode) }));
          }
        } else if (pfx) {
          for (const text of pfx.texts) {
            rules.push(
              string(s.quote, {
                prefix: pfx.fold ? { text, fold: true } : text,
                escape: esc,
                triple: s.triple,
                multiline: s.triple || s.multiline,
              }),
            );
          }
        } else {
          rules.push(
            string(s.quote, {
              escape: esc,
              triple: s.triple,
              multiline: s.triple || s.multiline,
            }),
          );
        }
      }

      if (spec.words.typeAfterArrow && typeExpect) {
        rules.push(
          lit("->", "oper", {
            prevIn: spec.words.typeAfterArrow === "spaced" ? cs.ws : undefined,
            trans: g.push(typeExpect),
          }),
        );
      }

      rules.push(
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

      rules.push(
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
        lit(CODE_PUNCT, "punct"),
        lit(CODE_OPER, "oper"),
      );

      root.skipSpaces().rules(...rules);
      const interpRules = interpNoLineComments
        ? rules.filter((r) => !(r.r === "comment" && !r.block))
        : rules;
      interpPair?.wire(interpRules);

      for (const { mode, prefix } of deferred) {
        mode.rules(...prefix, ...rules);
      }
    },
  );
}
