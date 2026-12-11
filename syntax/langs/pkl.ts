import {
  BACKTICK_IDENT,
  codeLang,
  cs,
  esc,
  interp,
  lit,
  p,
  rule,
  sigilIdent,
  strSpec,
  words,
} from "../dsl/index.ts";

const pklStarKwds = words({ kwd: "import read" });

export default codeLang({
  name: "pkl",
  group: "data",
  extensions: ["pkl"],
  rules: (g, ctx) => {
    const extRaw1 = g.interpString("pklExtRaw1", {
      close: '"""#',
      multiline: true,
      exprOpener: "\\#(",
      exprMode: ctx.interpExpr!,
      extraRules: [rule(p.seq("\\", "#", p.char(cs.not("(\n"))).emit("esc"))],
    });
    const extStr1 = g.interpString("pklExtStr1", {
      close: '"#',
      exprOpener: "\\#(",
      exprMode: ctx.interpExpr!,
      extraRules: [rule(p.seq("\\", "#", p.char(cs.not("(\n"))).emit("esc"))],
    });

    return [
      sigilIdent("@", { emit: "kwd" }),
      rule(
        p.classifySpan(
          (key) => p.seq(key(p.ident(cs.lower, cs.lower)), p.char(cs.of("*?"))),
          pklStarKwds,
          "plain",
          { requireHit: true },
        ),
        { prevNot: cs.identCont },
      ),
      rule(
        p
          .delimited({
            capture: p.span(cs.of("#"), { min: 2 }),
            openAfter: '"""',
            closePre: '"""',
          })
          .emit("str"),
      ),
      rule(
        p
          .delimited({
            capture: p.span(cs.of("#"), { min: 2 }),
            openAfter: '"',
            closePre: '"',
          })
          .emit("str"),
      ),
      lit('#"""', "str", { trans: g.push(extRaw1) }),
      lit('#"', "str", { trans: g.push(extStr1) }),
    ];
  },
  words: {
    keywords:
      "abstract amends as class const else extends external fixed for function hidden if import in is let local module new open out outer read super this throw trace typealias when",
    types:
      "Any Boolean Bytes Duration DataSize Float Int Int8 Int16 Int32 IntSeq List Listing Mapping Mixin Number Pair Regex Set String Typed Dynamic",
    constants: "true false null",
    typeAfter: "class extends amends is as new",
    typeAliasAfter: "typealias",
    typeParams: "<>",
    typeBinOps: ["|"],
    funcAfter: "function",
    paramTypes: "colon-return",
    rawIdent: BACKTICK_IDENT,
  },
  comments: { line: ["///", "//"], block: ["/*", "*/"], nested: true },
  strings: [
    strSpec('"')
      .withTriple()
      .escape(esc.backslash("uBrace"))
      .interp(interp.expr("\\(")),
  ],
});
