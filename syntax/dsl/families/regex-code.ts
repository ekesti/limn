import { defineLang, type GrammarBuilder, type ModeBuilder } from "../builder.ts";
import { type CharSet, cs } from "../charset.ts";
import { regexLiteral } from "../helpers.ts";
import {
  CODE_OPER,
  ident,
  lineComment,
  lit,
  type ModeRef,
  number,
  type SyntaxLang,
  type SyntaxLangMeta,
  type SyntaxRule,
  type SyntaxWordCheck,
  type SyntaxWordTrans,
  type Trans,
} from "../rules.ts";
import { words } from "../words.ts";

export interface RegexCodeContext {
  readonly toExpr: Trans | undefined;
  readonly toVal: Trans | undefined;
  readonly valRetMode: ModeRef;
}

export interface RegexCodeLangInput extends SyntaxLangMeta {
  readonly words: {
    readonly keywords: string;
    readonly constants?: string;
    readonly cont?: CharSet;
    readonly exprKeywords?: string | "all";
    readonly typeAfter?: string;
    readonly funcAfter?: string;
    readonly checks?: readonly SyntaxWordCheck[];
  };
  readonly regex: {
    readonly flags: string;
    readonly allowDoubleSlash?: boolean;
  };
  readonly comment?: string;
  readonly interpBraces?: boolean;
  readonly afterDot?: boolean;
  readonly dotLeadingNumber?: boolean;
  readonly exprPunct?: readonly string[];
  readonly valPunct?: readonly string[];
  readonly rules: (
    g: GrammarBuilder,
    init: { readonly root: ModeRef; readonly interpExpr?: ModeRef },
  ) => (ctx: RegexCodeContext) => readonly SyntaxRule[];
}

export function regexCodeLang(spec: RegexCodeLangInput): SyntaxLang {
  const table = words({
    kwd: spec.words.keywords,
    const: spec.words.constants,
  });
  const cont = spec.words.cont ?? cs.identCont;
  const exprKwdList =
    spec.words.exprKeywords && spec.words.exprKeywords !== "all"
      ? spec.words.exprKeywords.split(/\s+/).filter(Boolean)
      : [];
  const typeAfterWords = (spec.words.typeAfter ?? "").split(/\s+/).filter(Boolean);
  const funcAfterWords = (spec.words.funcAfter ?? "").split(/\s+/).filter(Boolean);
  const exprPunct = spec.exprPunct ?? ["(", "[", "{", ",", ";", ":"];
  const valPunct = spec.valPunct ?? [")", "]", "}"];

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
      const root = g.mode("root");
      const rootVal = g.mode("rootVal");
      const afterDot = spec.afterDot ? g.afterDot({ cont }) : undefined;
      const typeExpect =
        typeAfterWords.length > 0 ? g.typeExpect({ cont, table }) : undefined;
      const funcExpect =
        funcAfterWords.length > 0
          ? g.expect(
              "funcExpect",
              ident({ cont, table, fallback: "func", trans: g.pop() }),
            )
          : undefined;
      const interpExpr = spec.interpBraces ? g.mode("interpExpr") : undefined;
      const interpExprVal = spec.interpBraces ? g.mode("interpExprVal") : undefined;
      const interpNested = spec.interpBraces ? g.mode("interpNested") : undefined;
      const interpNestedVal = spec.interpBraces ? g.mode("interpNestedVal") : undefined;

      const buildExtra = spec.rules(g, { root, interpExpr });

      const buildRules = (
        allowRegex: boolean,
        toExpr: Trans | undefined,
        toVal: Trans | undefined,
        valRetMode: ModeRef,
      ): SyntaxRule[] => {
        const wordTrans: SyntaxWordTrans[] = [
          ...(typeExpect
            ? typeAfterWords.map((word) => ({
                word,
                trans: g.push(typeExpect, { returnTo: valRetMode }),
              }))
            : []),
          ...(funcExpect
            ? funcAfterWords.map((word) => ({
                word,
                trans: g.push(funcExpect, { returnTo: valRetMode }),
              }))
            : []),
          ...exprKwdList.map((word) => ({ word, trans: toExpr ?? g.stay() })),
        ];

        const rules: SyntaxRule[] = [];
        if (spec.dotLeadingNumber) {
          rules.push(number({ dotLeading: true, trans: toVal }));
        }
        rules.push(lineComment(spec.comment ?? "#"));
        if (allowRegex) {
          rules.push(
            regexLiteral(spec.regex.flags, {
              allowDoubleSlash: spec.regex.allowDoubleSlash,
              trans: toVal,
            }),
          );
        }
        rules.push(...buildExtra({ toExpr, toVal, valRetMode }));
        if (afterDot) {
          rules.push(
            lit(["...", ".."], "punct", { trans: toVal }),
            lit(".", "punct", { trans: g.push(afterDot, { returnTo: valRetMode }) }),
          );
        }
        rules.push(
          ident({
            cont,
            table,
            callParen: true,
            checks: spec.words.checks,
            kindTrans:
              spec.words.exprKeywords === "all" && toExpr
                ? { kind: "kwd", trans: toExpr }
                : undefined,
            wordTrans: wordTrans.length > 0 ? wordTrans : undefined,
            fallback: "plain",
            trans: toVal,
          }),
          number({ trans: toVal }),
          lit(exprPunct, "punct", { trans: toExpr }),
          lit(valPunct, "punct", { trans: toVal }),
          lit(CODE_OPER, "oper", { trans: toExpr }),
        );
        return rules;
      };

      const wirePair = (base: ModeBuilder, val: ModeBuilder, lead: readonly SyntaxRule[] = []) => {
        base
          .skipSpaces()
          .rules(...lead, ...buildRules(true, undefined, g.to(val), val));
        val
          .skipSpaces()
          .onNewline(g.to(base))
          .rules(...lead, ...buildRules(false, g.to(base), undefined, val));
      };

      wirePair(root, rootVal);

      if (interpExpr && interpExprVal && interpNested && interpNestedVal) {
        const wireInterp = (base: ModeBuilder, val: ModeBuilder, closeKind: "kwd" | "punct") =>
          wirePair(base, val, [
            lit("{", "punct", { trans: g.push(interpNested, { returnTo: val }) }),
            lit("}", closeKind, { trans: g.pop() }),
          ]);
        wireInterp(interpExpr, interpExprVal, "kwd");
        wireInterp(interpNested, interpNestedVal, "punct");
      }
    },
  );
}
