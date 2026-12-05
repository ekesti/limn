import { esc } from "../escape.ts";
import { defineLang } from "../builder.ts";
import { type CharSet, cs } from "../charset.ts";
import { p } from "../pattern.ts";
import {
  blockComment,
  ident,
  identRule,
  lineComment,
  lit,
  rule,
  string,
  type SyntaxLang,
  type SyntaxLangMeta,
  type SyntaxRule,
} from "../rules.ts";
import { words } from "../words.ts";

export interface LispLangInput extends SyntaxLangMeta {
  readonly words: {
    readonly keywords: string;
    readonly constants?: string;
    readonly funcAfter?: string;
    readonly constAfter?: string;
    readonly typeAfter?: string;
    readonly foldCase?: boolean;
    readonly cont: CharSet;
  };
  readonly openers?: readonly string[];
  readonly closers?: readonly string[];
  readonly blockComment?: boolean;
  readonly charPrefix?: string;
  readonly punct: readonly string[];
  readonly rules?: readonly SyntaxRule[];
}

export function lispLang(spec: LispLangInput): SyntaxLang {
  const table = words({
    foldCase: spec.words.foldCase,
    kwd: spec.words.keywords,
    const: spec.words.constants,
  });
  const openers = spec.openers ?? ["("];
  const closers = spec.closers ?? [")"];
  const charPrefix = spec.charPrefix ?? "#\\";
  const cont = spec.words.cont;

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
      const afterOpen = g.mode("afterOpen");

      // Only treat a digit-leading token (with optional +/- sign) as a number when not followed
      // by symbol continuation chars (so symbols like `1+`, `1-`, `2d-vec` stay intact).
      const numPat = p
        .seq(
          p.opt(p.char(cs.of("+-"))),
          p.look(p.char(cs.digit)),
          p.stdNum(),
          p.opt(
            p.choice(
              p.seq("/", p.span(cs.digit, { min: 1 })),
              p.seq(p.char(cs.of("dDfFsSlL")), p.opt(p.char(cs.of("+-"))), p.span(cs.digit, { min: 1 })),
              p.char(cs.of("MN")),
            ),
          ),
          p.notLook(p.char(cont)),
        )
        .emit("num");

      const commentRules: SyntaxRule[] = [
        lineComment(";"),
        ...(spec.blockComment ? [blockComment("#|", "|#", { nested: true })] : []),
      ];

      const shared: SyntaxRule[] = [
        ...commentRules,
        ...(spec.rules ?? []),
        string('"', { multiline: true, escape: esc.backslash() }),
        rule(
          p
            .seq(charPrefix, p.choice(p.span(cs.identCont, { min: 1 }), p.anyUtf8()))
            .emit("str"),
        ),
        rule(numPat),
        lit(spec.punct, "punct"),
      ];

      const symStart = cs.identStart.union(cs.digit, "+-*/<>=!?");
      const funcAfterWords = (spec.words.funcAfter ?? "").split(/\s+/).filter(Boolean);
      const constAfterWords = (spec.words.constAfter ?? "").split(/\s+/).filter(Boolean);
      const typeAfterWords = (spec.words.typeAfter ?? "").split(/\s+/).filter(Boolean);

      const makeDeclMode = (name: string, emit: "func" | "const" | "type") =>
        g
          .mode(name)
          .skipSpaces()
          .onDefault(g.toReconsume(root))
          .rules(
            ...commentRules,
            ident({ start: symStart, cont, fallback: emit, trans: g.to(root) }),
          );

      const funcExpect = funcAfterWords.length > 0 ? makeDeclMode("funcExpect", "func") : undefined;
      const constExpect =
        constAfterWords.length > 0 ? makeDeclMode("constExpect", "const") : undefined;
      const typeExpect = typeAfterWords.length > 0 ? makeDeclMode("typeExpect", "type") : undefined;

      root.skipSpaces().rules(
        lit(openers, "punct", { trans: g.to(afterOpen) }),
        ...shared,
        ident({ start: symStart, cont, table, fallback: "var" }),
      );

      let headIdent = identRule({
        start: symStart,
        cont,
        table,
        fallback: "func",
      }).trans(g.to(root));
      if (funcExpect) headIdent = headIdent.onWords(funcAfterWords, g.to(funcExpect));
      if (constExpect) headIdent = headIdent.onWords(constAfterWords, g.to(constExpect));
      if (typeExpect) headIdent = headIdent.onWords(typeAfterWords, g.to(typeExpect));

      afterOpen
        .skipSpaces()
        .onDefault(g.toReconsume(root))
        .rules(
          ...commentRules,
          lit(openers, "punct"),
          lit(closers, "punct", { trans: g.to(root) }),
          rule(numPat, { trans: g.to(root) }),
          headIdent.toRule(),
        );
    },
  );
}
