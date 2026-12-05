import {
  cs,
  esc,
  heredoc,
  lit,
  p,
  pairedDelimBody,
  regexCodeLang,
  rule,
  sigilIdent,
} from "../dsl/index.ts";

const RB_CONT = cs.identCont.union("?!");

export default regexCodeLang({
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
    // Unspaced Ruby hash shorthand keys (e.g. `{ if: 1, end: 2 }`); spaced `true : false` stays ternary.
    checks: [
      {
        when: "beforeTable",
        match: p.seq(":", p.notLook(":")),
        emit: "prop",
        noSpace: true,
      },
    ],
  },
  regex: { flags: "imxouesn", allowDoubleSlash: true },
  interpBraces: true,
  afterDot: true,
  dotLeadingNumber: true,
  rules: (g, { root, interpExpr }) => {
    const rbEscapes = esc.backslash("hex2", "u4", "uBrace", "oct3");
    const interpStr = g.interpString("interpStr", {
      close: '"',
      multiline: true,
      exprOpener: "#{",
      exprMode: interpExpr,
      escape: rbEscapes,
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
        lit("#{", "kwd", { trans: g.push(interpExpr!) }),
        rule(p.escape(rbEscapes).emit("esc")),
      );

    const delimWord = p.seq(p.char(cs.identStart), p.span(cs.identCont, { max: 31 }));
    const restOfLine = p.span(cs.not("\n")).embedMode(root);
    const rbPercentBody = pairedDelimBody();

    const rbDoc = heredoc().noSpace().restOfLine(restOfLine);
    const rbQuotedDoc = rbDoc.delim((cap) => p.seq("'", cap(delimWord), "'"));
    const rbInterpDoc = rbDoc
      .delim((cap) => p.choice(p.seq('"', cap(delimWord), '"'), cap(delimWord)))
      .bodyMode(heredocStr);
    const rbHeredocs = [
      rbQuotedDoc.open("<<~", { strip: "ws" }),
      rbInterpDoc.open("<<~", { strip: "ws" }),
      rbQuotedDoc.open("<<-", { strip: "ws" }),
      rbInterpDoc.open("<<-", { strip: "ws" }),
      rbQuotedDoc.open("<<"),
      rbInterpDoc.open("<<"),
    ];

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
      ...(toVal
        ? [
            // Ruby character literal (`?a`, `?"`, `?'`, `?/`, `?\n`, `?\x41`) in expression position
            rule(
              p.seq(
                p.lit("?").emit("str"),
                p.choice(
                  p.seq(p.look("\\"), p.escape(rbEscapes).emit("esc")),
                  p.seq(p.char(cs.identCont), p.notLook(p.char(cs.identCont))).emit("str"),
                  p.seq(p.notLook(p.char(cs.identCont.union(cs.allWs))), p.anyUtf8()).emit("str"),
                ),
              ),
              { trans: toVal },
            ),
          ]
        : []),
      // Ruby percent literals (%w[...], %q(...), %Q(...), %i[...], %r/.../, %(...))
      rule(
        p
          .seq("%", p.opt(p.char(cs.of("qQwWiIrxs"))), rbPercentBody, p.span(cs.of("imxouesn")))
          .emit("str"),
        { prevNot: cs.identCont.union(")]}"), trans: toVal },
      ),
      lit("::", "punct", { trans: toExpr }),
      sigilIdent(":", { cont: RB_CONT, prevNot: cs.identCont, emit: "const", trans: toVal }),
      // Special global variables ($!, $@, $?, $$, $1, $&, $~, $_, etc.)
      rule(
        p
          .seq("$", p.choice(p.span(cs.digit, { min: 1 }), p.char(cs.of("!@?$&`'+~/\\,;.<>=*_~:"))))
          .emit("var"),
        { trans: toVal },
      ),
      sigilIdent("$", { cont: RB_CONT, emit: "var", trans: toVal }),
      sigilIdent("@@", { cont: RB_CONT, emit: "var", trans: toVal }),
      sigilIdent("@", { cont: RB_CONT, emit: "var", trans: toVal }),
      lit('"', "str", { trans: g.push(interpStr, { returnTo: valRetMode }) }),
      lit("'", "str", { trans: g.push(singleStr, { returnTo: valRetMode }) }),
      ...rbHeredocs.map((h) => h.toRule({ trans: toVal })),
    ];
  },
});
