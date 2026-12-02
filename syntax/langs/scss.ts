import {
  cssPrefixed,
  cssStrEsc,
  lineComment,
  lit,
  stylesheetLang,
} from "../dsl/index.ts";

export default stylesheetLang({
  name: "scss",
  aliases: ["sass", "less"],
  group: "web",
  extensions: ["scss", "sass", "less"],
  rootHexColors: true,
  extraComments: [lineComment("//")],
  extraHead: [cssPrefixed("$", { emit: "var" })],
  strings: (g, exprRules) => {
    const interp = g.mode("scssInterp").skipSpaces();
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
    const strRules = [
      lit('"', "str", { trans: g.push(dbl) }),
      lit("'", "str", { trans: g.push(sgl) }),
      lit("#{", "kwd", { trans: g.push(interp) }),
    ];
    interp.rules(lit("}", "kwd", { trans: g.pop() }), ...exprRules(strRules));
    return strRules;
  },
});
