import {
  cs,
  cssPrefixed,
  cssStrEsc,
  lineComment,
  lit,
  p,
  rule,
  stylesheetLang,
} from "../dsl/index.ts";

export default stylesheetLang({
  name: "scss",
  aliases: ["less", "postcss"],
  group: "web",
  extensions: ["scss", "less"],
  rootHexColors: true,
  extraComments: [lineComment("//")],
  extraHead: [cssPrefixed("$", { emit: "var" })],
  strings: (g, exprRules) => {
    const interp = g.mode("scssInterp").skipSpaces();
    const urlBody = g.mode("scssUrl");
    const dbl = g.interpString("scssDblStr", {
      close: '"',
      exprOpener: "#{",
      exprMode: interp,
      extraRules: [cssStrEsc],
    });
    const sgl = g.interpString("scssSglStr", {
      close: "'",
      exprOpener: "#{",
      exprMode: interp,
      extraRules: [cssStrEsc],
    });
    urlBody
      .defaultKind("str")
      .onNewline(g.pop())
      .rules(
        lit(")", "punct", { trans: g.pop() }),
        rule(p.seq("(", p.span(cs.not(")\n")), p.opt(")")).emit("str")),
        lit("#{", "kwd", { trans: g.push(interp) }),
        rule(p.seq("\\", p.char(cs.not("\n"))).emit("esc")),
        rule(p.seq(p.span(cs.ws, { min: 1 }).emit("plain"), p.look(p.choice(")", p.atEol())))),
      );
    const scssUnquotedUrl = rule(
      p.seq(
        p.litFold("url").emit("func"),
        p.lit("(").emit("punct"),
        p.span(cs.ws),
        p.notLook(p.char(cs.of("\"'$"))),
      ),
      { prevNot: cs.hyphenIdent, trans: g.push(urlBody) },
    );
    const strRules = [
      lit('"', "str", { trans: g.push(dbl) }),
      lit("'", "str", { trans: g.push(sgl) }),
      lit("#{", "kwd", { trans: g.push(interp) }),
      scssUnquotedUrl,
    ];
    interp.rules(lit("}", "kwd", { trans: g.pop() }), ...exprRules(strRules));
    return strRules;
  },
});
