import {
  CODE_OPER,
  cs,
  defineDerivedLang,
  defineLang,
  ident,
  lineComment,
  lit,
  type ModeRef,
  nextRune,
  number,
  p,
  regexLiteral,
  rule,
  sigilIdent,
  type SyntaxLang,
  type SyntaxRule,
  type SyntaxWordTrans,
  type Trans,
  words,
} from "../dsl/index.ts";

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

const rbTable = words({
  kwd: "BEGIN END alias and begin break case class def defined? do else elsif end ensure for if in module next not or redo rescue retry return super then undef unless until when while yield require require_relative attr_reader attr_writer attr_accessor include extend prepend raise",
  const: "true false nil self __FILE__ __LINE__ __ENCODING__",
});

const RB_CONT = cs.identCont.union("?!");

const rbLang: SyntaxLang = defineLang(
  {
    name: "rb",
    aliases: ["ruby"],
    group: "scripting",
    extensions: ["rb"],
  },
  (g) => {
    const root = g.mode("root");
    const rootVal = g.mode("rootVal");
    const afterDot = g.afterDot({ cont: RB_CONT });
    const typeExpect = g.typeExpect({ cont: RB_CONT, table: rbTable });
    const interpExpr = g.mode("interpExpr");
    const interpExprVal = g.mode("interpExprVal");
    const interpNested = g.mode("interpNested");
    const interpNestedVal = g.mode("interpNestedVal");
    const interpStr = g.interpString("interpStr", {
      close: '"',
      multiline: true,
      exprOpener: "#{",
      exprMode: interpExpr,
      backslashEscapes: true,
    });
    const singleStr = g.interpString("singleStr", {
      close: "'",
      multiline: true,
      escLits: ["\\'", "\\\\"],
    });
    const heredocStr = g.mode("heredocStr");
    heredocStr
      .defaultKind("str")
      .onNewline(g.stay())
      .rules(
        lit("#{", "kwd", { trans: g.push(interpExpr) }),
        nextRune("\\", "esc"),
      );

    const buildRules = (
      allowRegex: boolean,
      toExpr: Trans | undefined,
      toVal: Trans | undefined,
      valRetMode: ModeRef,
    ): SyntaxRule[] => {
      const wordTrans: SyntaxWordTrans[] = [
        { word: "class", trans: g.push(typeExpect, { returnTo: valRetMode }) },
        { word: "module", trans: g.push(typeExpect, { returnTo: valRetMode }) },
        ...RUBY_EXPR_KWDS.map((kw) => ({ word: kw, trans: toExpr ?? g.stay() })),
      ];
      const rules: SyntaxRule[] = [
        number({ dotLeading: true, trans: toVal }),
        rule(
          p
            .seq(
              "=begin",
              p.spaceOrEof(),
              p.until("\n=end", { consumeClose: true }),
              p.span(cs.not("\n")),
            )
            .emit("cmnt"),
          { atLineStart: true, trans: toVal },
        ),
        lit("::", "punct", { trans: toExpr }),
        sigilIdent(":", {
          cont: RB_CONT,
          prevNot: cs.identCont,
          emit: "const",
          trans: toVal,
        }),
      ];
      if (allowRegex) {
        rules.push(regexLiteral("imxouesn", { allowDoubleSlash: true, trans: toVal }));
      }
      rules.push(
        sigilIdent("$", { cont: RB_CONT, emit: "var", trans: toVal }),
        sigilIdent("@@", { cont: RB_CONT, emit: "var", trans: toVal }),
        sigilIdent("@", { cont: RB_CONT, emit: "var", trans: toVal }),
        lineComment("#"),
        lit('"', "str", { trans: g.push(interpStr, { returnTo: valRetMode }) }),
        lit("'", "str", { trans: g.push(singleStr, { returnTo: valRetMode }) }),
        ...(
          [
            ["<<~", " "],
            ["<<-", " "],
            ["<<", undefined],
          ] as const
        ).flatMap(([open, stripByte]) => {
          const delimWord = p.seq(p.char(cs.identStart), p.span(cs.identCont, { max: 31 }));
          const restOfLine = p.span(cs.not("\n")).embed("rb");
          return [
            rule(
              p.heredoc({
                open,
                openKind: "oper",
                space: p.empty(),
                stripByte,
                delim: (cap) => p.seq("'", cap(delimWord), "'"),
                delimKind: "kwd",
                restOfLine,
                bodyKind: "str",
              }),
              { trans: toVal },
            ),
            rule(
              p.heredoc({
                open,
                openKind: "oper",
                space: p.empty(),
                stripByte,
                delim: (cap) => p.choice(p.seq('"', cap(delimWord), '"'), cap(delimWord)),
                delimKind: "kwd",
                restOfLine,
                bodyKind: "plain",
                bodyEmbed: "rb-heredoc",
              }),
              { trans: toVal },
            ),
          ];
        }),
        lit(["...", ".."], "punct", { trans: toVal }),
        lit(".", "punct", { trans: g.push(afterDot, { returnTo: valRetMode }) }),
        ident({
          cont: RB_CONT,
          table: rbTable,
          callParen: true,
          wordTrans,
          fallback: "plain",
          trans: toVal,
        }),
        number({ trans: toVal }),
        lit(["(", "[", "{", ",", ";", ":"], "punct", { trans: toExpr }),
        lit([")", "]", "}"], "punct", { trans: toVal }),
        lit(CODE_OPER, "oper", { trans: toExpr }),
      );
      return rules;
    };

    root.skipSpaces().rules(...buildRules(true, undefined, g.to(rootVal), rootVal));
    rootVal
      .skipSpaces()
      .onNewline(g.to(root))
      .rules(...buildRules(false, g.to(root), undefined, rootVal));

    const wireInterpPair = (
      base: typeof interpExpr,
      val: typeof interpExprVal,
      closeKind: "kwd" | "punct",
    ) => {
      const lead = [
        lit("{", "punct", { trans: g.push(interpNested, { returnTo: val }) }),
        lit("}", closeKind, { trans: g.pop() }),
      ];
      base
        .skipSpaces()
        .rules(...lead, ...buildRules(true, undefined, g.to(val), val));
      val
        .skipSpaces()
        .onNewline(g.to(base))
        .rules(...lead, ...buildRules(false, g.to(base), undefined, val));
    };

    wireInterpPair(interpExpr, interpExprVal, "kwd");
    wireInterpPair(interpNested, interpNestedVal, "punct");
  },
);

const RB_LANGS: readonly SyntaxLang[] = [
  rbLang,
  defineDerivedLang({
    name: "rb-heredoc",
    group: "scripting",
    internal: true,
    baseLang: "rb",
    entryMode: "heredocStr",
  }),
];

export default RB_LANGS;
