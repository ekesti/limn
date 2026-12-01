import {
  cs,
  defineDerivedLang,
  lit,
  nextRune,
  p,
  pairedDelimBody,
  regexCodeLang,
  rule,
  sigilIdent,
  type SyntaxLang,
} from "../dsl/index.ts";

const RB_CONT = cs.identCont.union("?!");

const rbLang: SyntaxLang = regexCodeLang({
  name: "rb",
  aliases: ["ruby"],
  group: "scripting",
  extensions: ["rb"],
  words: {
    keywords:
      "BEGIN END alias and begin break case class def defined? do else elsif end ensure for if in module next not or redo rescue retry return super then undef unless until when while yield require require_relative attr_reader attr_writer attr_accessor include extend prepend raise",
    constants: "true false nil self __FILE__ __LINE__ __ENCODING__",
    cont: RB_CONT,
    exprKeywords:
      "return when if unless while until and or not in then else elsif case do begin rescue ensure yield raise",
    typeAfter: "class module",
    funcAfter: "def",
  },
  regex: { flags: "imxouesn", allowDoubleSlash: true },
  interpBraces: true,
  afterDot: true,
  dotLeadingNumber: true,
  rules: (g, { interpExpr }) => {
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
    g.mode("heredocStr")
      .defaultKind("str")
      .onNewline(g.stay())
      .rules(
        lit("#{", "kwd", { trans: g.push(interpExpr!) }),
        nextRune("\\", "esc"),
      );

    const delimWord = p.seq(p.char(cs.identStart), p.span(cs.identCont, { max: 31 }));
    const restOfLine = p.span(cs.not("\n")).embed("rb");
    const rbPercentBody = pairedDelimBody();

    return ({ toExpr, toVal, valRetMode }) => [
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
      // Ruby percent literals (%w[...], %q(...), %Q(...), %i[...], %r/.../, %(...))
      rule(
        p
          .seq("%", p.opt(p.char(cs.of("qQwWiIrxs"))), rbPercentBody, p.span(cs.of("imxouesn")))
          .emit("str"),
        { prevNot: cs.identCont.union(")]}"), trans: toVal },
      ),
      lit("::", "punct", { trans: toExpr }),
      // Unspaced Ruby hash shorthand keys (e.g. `{ if: 1, end: 2 }`); spaced `true : false` stays ternary.
      rule(
        p.seq(
          p.char(cs.identStart),
          p.span(cs.identCont),
          p.look(p.seq(":", p.notLook(":"))),
        ),
        { trans: toVal },
      ),
      sigilIdent(":", { cont: RB_CONT, prevNot: cs.identCont, emit: "const", trans: toVal }),
      sigilIdent("$", { cont: RB_CONT, emit: "var", trans: toVal }),
      sigilIdent("@@", { cont: RB_CONT, emit: "var", trans: toVal }),
      sigilIdent("@", { cont: RB_CONT, emit: "var", trans: toVal }),
      lit('"', "str", { trans: g.push(interpStr, { returnTo: valRetMode }) }),
      lit("'", "str", { trans: g.push(singleStr, { returnTo: valRetMode }) }),
      ...(
        [
          ["<<~", "ws"],
          ["<<-", "ws"],
          ["<<", undefined],
        ] as const
      ).flatMap(([open, strip]) => [
        rule(
          p.heredoc({
            open,
            openKind: "oper",
            space: p.empty(),
            strip,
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
            strip,
            delim: (cap) => p.choice(p.seq('"', cap(delimWord), '"'), cap(delimWord)),
            delimKind: "kwd",
            restOfLine,
            bodyKind: "plain",
            bodyEmbed: "rb-heredoc",
          }),
          { trans: toVal },
        ),
      ]),
    ];
  },
});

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
