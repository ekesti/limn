import { esc } from "../escape.ts";
import { defineLang } from "../builder.ts";
import { type CharSet, cs } from "../charset.ts";
import { p } from "../pattern.ts";
import {
  blockComment,
  ident,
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
      rustCfg: spec.rustCfg,
    },
    (g) => {
      const root = g.mode("root");
      const afterOpen = g.mode("afterOpen");

      // Only treat a digit-leading token as a number when not followed by symbol continuation chars
      // (so symbols like `1+`, `1-`, `2d-vec` stay intact instead of splitting off the leading digit).
      const numPat = p
        .seq(
          p.look(p.char(cs.digit)),
          p.stdNum(),
          p.opt(p.seq("/", p.span(cs.digit, { min: 1 }))),
          p.notLook(p.char(cont)),
        )
        .emit("num");

      const shared: SyntaxRule[] = [
        lineComment(";"),
        ...(spec.blockComment ? [blockComment("#|", "|#", { nested: true })] : []),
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

      root.skipSpaces().rules(
        lit(openers, "punct", { trans: g.push(afterOpen) }),
        ...shared,
        ident({ start: cs.identStart.union(cs.digit), cont, table, fallback: "plain" }),
      );

      afterOpen
        .skipSpaces()
        .onDefault(g.popReconsume())
        .rules(
          lit(openers, "punct", { trans: g.push(afterOpen) }),
          lit(closers, "punct", { trans: g.pop() }),
          rule(numPat, { trans: g.pop() }),
          ident({
            start: cs.identStart.union(cs.digit, "+-*/<>=!?"),
            cont,
            table,
            fallback: "func",
            trans: g.pop(),
          }),
        );
    },
  );
}
