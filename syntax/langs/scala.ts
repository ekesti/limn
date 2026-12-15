import { BACKTICK_IDENT, charLiteral, codeLang, cs, esc, interp, lit, p, rule, strSpec } from "../dsl/index.ts";

const scalaEsc = esc.backslash("u4", "oct3");
const scalaInterp = strSpec('"').withTriple().interp(interp.dollar()).escLits("$$");

export default codeLang({
  name: "scala",
  aliases: ["sc"],
  group: "app",
  extensions: ["scala", "sc"],
  words: {
    keywords:
      "abstract case catch class def do else extends final finally for forSome if implicit import lazy match new object override package private protected return sealed super then this throw trait try type val var while with yield",
    softKeywords: "enum export given using",
    types:
      "Any AnyRef AnyVal Boolean Byte Char Double Float Int Long Nothing Null Short String Unit Option Some None Either Left Right List Seq Set Map Vector Future Try",
    constants: "true false null",
    typeAfter: "class trait object enum extends new",
    typeListAfter: "with",
    typeAliasAfter: "type",
    typePathSep: ".",
    typeBinOps: ["|", "&"],
    typeGroupOpen: ["("],
    funcAfter: "def",
    paramTypes: "colon-return",
    varAfter: "val var",
    varTyped: true,
    rawIdent: BACKTICK_IDENT,
    camelType: true,
    genericCall: "[]",
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true },
  strings: [
    scalaInterp.prefix(["s", "f"]).escape(scalaEsc),
    scalaInterp.prefix("raw"),
    strSpec('"').triple(),
    strSpec('"').escape(scalaEsc),
  ],
  rules: (g, ctx) => {
    const customDbl = g.interpString("customDbl", {
      close: '"',
      escape: scalaEsc,
      exprOpener: "${",
      exprMode: ctx.interpExpr!,
      bareDollarIdent: true,
      escLits: ["$$"],
    });
    const customTriple = g.interpString("customTriple", {
      close: '"""',
      multiline: true,
      exprOpener: "${",
      exprMode: ctx.interpExpr!,
      bareDollarIdent: true,
      escLits: ["$$"],
    });
    return [
      rule(p.seq(p.atStart(), "#!", p.span(cs.not("\n"))).emit("cmnt")),
      // Custom string interpolators (`sql"... ${user.id}"`, `json"""..."""`), leaving `s`/`f`/`raw` to `strings`
      rule(
        p.seq(
          p.notLook(p.seq(p.choice("raw", "s", "f"), '"""')),
          p.seq(p.char(cs.identStart), p.span(cs.identCont), '"""').emit("str"),
        ),
        { prevNot: cs.identCont, trans: g.push(customTriple) },
      ),
      rule(
        p.seq(
          p.notLook(p.seq(p.choice("raw", "s", "f"), '"')),
          p.seq(p.char(cs.identStart), p.span(cs.identCont), '"').emit("str"),
        ),
        { prevNot: cs.identCont, trans: g.push(customDbl) },
      ),
      // Single-character literal ('a', '\n') without swallowing Scala 3 quoted blocks '{ ... }
      charLiteral({ escape: scalaEsc }),
      lit("'", "punct"),
    ];
  },
  numberSuffix: p.char(cs.of("lLfFdD")),
  sigils: { prefixes: "@" },
});
