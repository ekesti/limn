import { defineLang, type GrammarBuilder, type ModeBuilder } from "../builder.ts";
import { type CharSet, cs } from "../charset.ts";
import { nextRune, regexLiteral } from "../helpers.ts";
import { p } from "../pattern.ts";
import {
  CODE_OPER,
  identRule,
  lineComment,
  lit,
  type ModeRef,
  number,
  rule,
  type SyntaxLang,
  type SyntaxLangMeta,
  type SyntaxRule,
  type SyntaxWordCheck,
  type Trans,
} from "../rules.ts";
import { words } from "../words.ts";

export interface RegexCodeContext {
  readonly allowRegex: boolean;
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
    },
    (g) => {
      const root = g.mode("root");
      const rootVal = g.mode("rootVal");
      const afterDot = spec.afterDot ? g.afterDot({ cont }) : undefined;
      const typeAfter =
        typeAfterWords.length > 0 ? g.mode("typeAfter") : undefined;
      const typeExpect =
        typeAfterWords.length > 0 ? g.mode("typeExpect") : undefined;
      if (typeExpect && typeAfter) {
        typeAfter
          .skipSpaces()
          .onNewline(g.pop())
          .onDefault(g.popReconsume())
          .rules(
            lit("::", "punct", { trans: g.to(typeExpect) }),
            lit("<", "oper", { trans: g.to(typeExpect) }),
          );
        typeExpect
          .skipSpaces()
          .onNewline(g.pop())
          .onDefault(g.popReconsume())
          .rules(
            lit("::", "punct"),
            identRule({ cont, table, fallback: "type" }).trans(g.to(typeAfter)).toRule(),
          );
      }

      const funcAfter =
        funcAfterWords.length > 0 ? g.mode("funcAfter") : undefined;
      const funcExpect =
        funcAfterWords.length > 0 ? g.mode("funcExpect") : undefined;
      if (funcExpect && funcAfter) {
        funcAfter
          .skipSpaces()
          .onNewline(g.pop())
          .onDefault(g.popReconsume())
          .rules(lit([".", "::"], "punct", { trans: g.to(funcExpect) }));
        funcExpect
          .skipSpaces()
          .onNewline(g.pop())
          .onDefault(g.popReconsume())
          .rules(
            identRule({ cont, table, fallback: "func" }).trans(g.to(funcAfter)).toRule(),
          );
      }
      const interpExpr = spec.interpBraces ? g.mode("interpExpr") : undefined;
      const interpExprVal = spec.interpBraces ? g.mode("interpExprVal") : undefined;
      const interpNested = spec.interpBraces ? g.mode("interpNested") : undefined;
      const interpNestedVal = spec.interpBraces ? g.mode("interpNestedVal") : undefined;
      const interpRegex = spec.interpBraces
        ? g
            .mode("interpRegex")
            .defaultKind("str")
            .onNewline(g.stay())
            .rules(
              rule(
                p.seq(
                  p.lit("/").emit("punct"),
                  ...(spec.regex.flags ? [p.span(cs.of(spec.regex.flags)).emit("kwd")] : []),
                ),
                { trans: g.pop() },
              ),
              nextRune("\\", "esc"),
              lit("#{", "kwd", { trans: g.push(interpExpr!) }),
            )
        : undefined;

      const buildExtra = spec.rules(g, { root, interpExpr });

      const buildRules = (
        allowRegex: boolean,
        toExpr: Trans | undefined,
        toVal: Trans | undefined,
        valRetMode: ModeRef,
      ): SyntaxRule[] => {
        let modeIdent = identRule({
          cont,
          table,
          callParen: true,
          checks: spec.words.checks,
          fallback: "var",
          trans: toVal,
        });
        if (spec.words.exprKeywords === "all" && toExpr) {
          modeIdent = modeIdent.onKind("kwd", toExpr);
        }
        if (typeExpect) {
          modeIdent = modeIdent.onWords(typeAfterWords, g.push(typeExpect, { returnTo: valRetMode }));
        }
        if (funcExpect) {
          modeIdent = modeIdent.onWords(funcAfterWords, g.push(funcExpect, { returnTo: valRetMode }));
        }
        if (exprKwdList.length > 0) {
          modeIdent = modeIdent.onWords(exprKwdList, toExpr ?? g.stay());
        }

        const rules: SyntaxRule[] = [lit(["\\\r\n", "\\\n"], "plain")];
        if (spec.dotLeadingNumber) {
          rules.push(number({ dotLeading: true, trans: toVal }));
        }
        rules.push(lineComment(spec.comment ?? "#"));
        if (allowRegex) {
          if (interpRegex) {
            rules.push(
              rule(
                p.seq(
                  p.lit("/").emit("punct"),
                  spec.regex.allowDoubleSlash ? p.notLook("*") : p.notLook(p.char(cs.of("/*"))),
                  p.look(
                    p.seq(
                      p.repeat(
                        p.choice(
                          p.seq("\\", p.char(cs.not("\n"))),
                          p.span(cs.not("/#\\\n"), { min: 1 }),
                          p.seq("#", p.notLook("{")),
                        ),
                      ),
                      "#{",
                    ),
                  ),
                ),
                { trans: g.push(interpRegex, { returnTo: valRetMode }) },
              ),
            );
          }
          rules.push(
            regexLiteral(spec.regex.flags, {
              allowDoubleSlash: spec.regex.allowDoubleSlash,
              interpBraces: spec.interpBraces,
              trans: toVal,
            }),
          );
        }
        rules.push(...buildExtra({ allowRegex, toExpr, toVal, valRetMode }));
        if (afterDot) {
          rules.push(
            lit(["...", ".."], "punct", { trans: toVal }),
            lit(".", "punct", { trans: g.push(afterDot, { returnTo: valRetMode }) }),
          );
        }
        rules.push(
          modeIdent.toRule(),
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
