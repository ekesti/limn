import { type CharSet, cs } from "../charset.ts";
import {
  blockComment,
  CODE_OPER,
  CODE_PUNCT,
  defineLang,
  type EscapeMode,
  type GrammarBuilder,
  ident,
  lineComment,
  lit,
  type ModeRef,
  number,
  rule,
  sigilIdent,
  string,
  type SyntaxLang,
  type SyntaxLangMeta,
  type SyntaxRule,
  type SyntaxWordTrans,
} from "../lang.ts";
import {
  blockCommentSkip,
  lineCommentSkip,
  p,
  type Pattern,
  quotedSkip,
} from "../pattern.ts";
import { words } from "../words.ts";

export type InterpolationKind =
  | "dollarBrace"
  | "dollarParen"
  | "hashBrace"
  | "backslashParen"
  | "brace";

export interface CodeStringSpec {
  readonly quote: string;
  readonly escape?: EscapeMode;
  readonly multiline?: boolean;
  readonly triple?: boolean;
  readonly interp?:
    | InterpolationKind
    | {
        readonly kind: InterpolationKind;
        readonly bareDollarIdent?: boolean;
      };
}

export interface CodeLangInput extends SyntaxLangMeta {
  readonly words: {
    readonly keywords?: string;
    readonly types?: string;
    readonly constants?: string;
    readonly foldCase?: boolean;
    readonly start?: CharSet;
    readonly cont?: CharSet;
    readonly bangMacros?: boolean;
    readonly genericCall?: "<>" | "[]";
    readonly typeAfter?: string;
    readonly typeAfterArrow?: boolean;
    readonly funcAfter?: string;
  };
  readonly comments?: {
    readonly line?: string | readonly string[];
    readonly block?: readonly [string, string];
    readonly nested?: boolean;
  };
  readonly strings?: readonly CodeStringSpec[];
  readonly interpExpr?: InterpolationKind;
  readonly sigils?: {
    readonly prefixes: string;
    readonly cont?: CharSet;
  };
  readonly preproc?: "c";
  readonly bracketAttr?: readonly string[];
  readonly extraRules?: readonly SyntaxRule[];
  readonly extend?: (
    g: GrammarBuilder,
    ctx: { readonly interpExpr?: ModeRef },
  ) => readonly SyntaxRule[];
}

function interpOpener(kind: InterpolationKind): string {
  switch (kind) {
    case "dollarBrace":
      return "${";
    case "dollarParen":
      return "$(";
    case "hashBrace":
      return "#{";
    case "brace":
      return "{";
    case "backslashParen":
      return "\\(";
  }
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
  if (kind === "<>") {
    return p.limit(
      128,
      p.seq(
        p.opt("::"),
        "<",
        p.notLook(p.char(cs.of(" \t\r\n="))),
        p.balanced("<", ">", {
          skip,
          requireClose: true,
          stop: cs.of("\n;{}"),
        }),
        p.span(cs.ws),
        "(",
      ),
    );
  }
  return p.limit(
    128,
    p.seq(
      "[",
      p.notLook(p.char(cs.of(" \t\r\n]"))),
      p.balanced("[", "]", {
        skip,
        requireClose: true,
        stop: cs.of("\n;{}"),
      }),
      p.span(cs.ws),
      "(",
    ),
  );
}

export function codeLang(spec: CodeLangInput): SyntaxLang {
  const mainTable = words({
    foldCase: spec.words.foldCase,
    kwd: spec.words.keywords,
    type: spec.words.types,
    const: spec.words.constants,
  });

  const startSet = spec.words.start ?? cs.identStart;
  const contSet = spec.words.cont ?? cs.identCont;

  let interpKind: InterpolationKind | undefined = spec.interpExpr;
  for (const s of spec.strings ?? []) {
    if (!s.interp) continue;
    const k = typeof s.interp === "string" ? s.interp : s.interp.kind;
    if (interpKind && interpKind !== k) {
      throw new Error(`${spec.name}: conflicting interpolation kinds ${interpKind} vs ${k}`);
    }
    interpKind = k;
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
      const genericChecks = spec.words.genericCall
        ? [
            {
              when: "onFallback" as const,
              match: genericCallPat(spec.words.genericCall, spec.comments),
              emit: "func" as const,
            },
          ]
        : undefined;

      // `root` is declared first so it is always mode 0 (startMode).
      const root = g.mode("root");
      const afterDot = g.afterDot({
        start: startSet,
        cont: contSet,
        checks: genericChecks,
      });
      const typeExpect = g.typeExpect({
        start: startSet,
        cont: contSet,
        table: mainTable,
      });
      const funcAfterWords = (spec.words.funcAfter ?? "").split(/\s+/).filter(Boolean);
      const funcExpect =
        funcAfterWords.length > 0
          ? g.expect(
              "funcExpect",
              ident({
                start: startSet,
                cont: contSet,
                table: spec.words.keywords
                  ? words({ foldCase: spec.words.foldCase, kwd: spec.words.keywords })
                  : undefined,
                fallback: "func",
                trans: g.pop(),
              }),
            )
          : undefined;

      const interpExprMode = interpKind ? g.mode("interpExpr") : undefined;
      const interpNestedMode = interpKind ? g.mode("interpNested") : undefined;

      const ppLine = spec.preproc === "c" ? g.mode("ppLine") : undefined;
      const ppInclude = spec.preproc === "c" ? g.mode("ppInclude") : undefined;

      const attrHead = spec.bracketAttr?.length ? g.mode("attrHead") : undefined;
      const attrBody = spec.bracketAttr?.length ? g.mode("attrBody") : undefined;
      const attrNested = spec.bracketAttr?.length ? g.mode("attrNested") : undefined;

      const rules: SyntaxRule[] = [number({ dotLeading: true })];

      if (ppLine && ppInclude) {
        rules.push(
          rule(
            p.seq("#", p.span(cs.ws), "include", p.notLook(p.char(cs.identCont))).emit("kwd"),
            { atLineStart: true, trans: g.push(ppInclude, { returnTo: ppLine }) },
          ),
          rule(
            p.seq("#", p.span(cs.ws), p.char(cs.identStart), p.span(cs.identCont)).emit("kwd"),
            { atLineStart: true, trans: g.to(ppLine) },
          ),
          lit("#", "kwd", { atLineStart: true, trans: g.to(ppLine) }),
        );
      }

      if (spec.extraRules?.length) {
        rules.push(...spec.extraRules);
      }
      if (spec.extend) {
        rules.push(...spec.extend(g, { interpExpr: interpExprMode }));
      }
      if (spec.bracketAttr?.length && attrHead) {
        rules.push(lit(spec.bracketAttr, "punct", { trans: g.push(attrHead) }));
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

      if (spec.comments?.line) {
        rules.push(lineComment(spec.comments.line));
      }
      if (spec.comments?.block) {
        rules.push(
          blockComment(spec.comments.block[0], spec.comments.block[1], {
            nested: spec.comments.nested,
          }),
        );
      }

      let interpIdx = 0;
      for (const s of spec.strings ?? []) {
        const esc = s.escape ?? "none";
        if (s.interp) {
          const kind = typeof s.interp === "string" ? s.interp : s.interp.kind;
          const bareDollar =
            typeof s.interp === "object" ? s.interp.bareDollarIdent : undefined;
          const delim = s.triple ? s.quote + s.quote + s.quote : s.quote;
          const modeName = `interpStr_${interpIdx++}`;
          const strMode = g.interpString(modeName, {
            close: delim,
            multiline: s.triple || s.multiline,
            exprOpener: interpOpener(kind),
            exprMode: interpExprMode,
            bareDollarIdent: bareDollar,
            backslashEscapes: esc === "backslash",
          });
          rules.push(lit(delim, "str", { trans: g.push(strMode) }));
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

      if (spec.words.typeAfterArrow) {
        rules.push(lit("->", "oper", { trans: g.push(typeExpect) }));
      }

      rules.push(
        lit(["...", ".."], "punct"),
        lit(".", "punct", { trans: g.push(afterDot) }),
      );

      const wordTrans: SyntaxWordTrans[] = [
        ...(spec.words.typeAfter ?? "")
          .split(/\s+/)
          .filter(Boolean)
          .map((word) => ({ word, trans: g.push(typeExpect) })),
        ...(funcExpect
          ? funcAfterWords.map((word) => ({ word, trans: g.push(funcExpect) }))
          : []),
      ];

      rules.push(
        ident({
          start: startSet,
          cont: contSet,
          table: mainTable,
          bangMacro: spec.words.bangMacros,
          callParen: true,
          checks: genericChecks,
          wordTrans: wordTrans.length > 0 ? wordTrans : undefined,
          fallback: "plain",
        }),
        number(),
        lit(CODE_PUNCT, "punct"),
        lit(CODE_OPER, "oper"),
      );

      root.skipSpaces().rules(...rules);

      if (interpKind && interpExprMode && interpNestedMode) {
        const parenInterp = interpKind === "backslashParen" || interpKind === "dollarParen";
        const openB = parenInterp ? "(" : "{";
        const closeB = parenInterp ? ")" : "}";
        interpExprMode
          .skipSpaces()
          .rules(
            lit(openB, "punct", { trans: g.push(interpNestedMode) }),
            lit(closeB, "kwd", { trans: g.pop() }),
            ...rules,
          );
        interpNestedMode
          .skipSpaces()
          .rules(
            lit(openB, "punct", { trans: g.push(interpNestedMode) }),
            lit(closeB, "punct", { trans: g.pop() }),
            ...rules,
          );
      }

      if (attrHead && attrBody && attrNested) {
        attrHead
          .skipSpaces()
          .onDefault(g.toReconsume(attrBody))
          .rules(
            lit("]", "punct", { trans: g.pop() }),
            lit(["::", "\\"], "punct"),
            rule(
              p
                .seq(
                  p.char(startSet),
                  p.span(contSet),
                  p.look(p.choice("::", "\\")),
                )
                .emit("var"),
            ),
            ident({
              start: startSet,
              cont: contSet,
              fallback: "var",
              trans: g.to(attrBody),
            }),
          );
        attrBody
          .skipSpaces()
          .rules(
            lit("[", "punct", { trans: g.push(attrNested) }),
            lit("]", "punct", { trans: g.pop() }),
            ...rules,
          );
        attrNested
          .skipSpaces()
          .rules(
            lit("[", "punct", { trans: g.push(attrNested) }),
            lit("]", "punct", { trans: g.pop() }),
            ...rules,
          );
      }

      if (ppLine && ppInclude) {
        ppLine
          .skipSpaces()
          .onNewline(g.to(root))
          .rules(lit(["\\\r\n", "\\\n"], "plain"), ...rules);
        ppInclude
          .skipSpaces()
          .onNewline(g.to(root))
          .onDefault(g.popReconsume())
          .rules(
            rule(p.seq("<", p.span(cs.not(">\n")), ">").emit("str"), {
              trans: g.to(ppLine),
            }),
          );
      }
    },
  );
}
