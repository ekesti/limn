import { codeLang, cs, esc, interp, lit, p, rule, sigilIdent, string, strSpec } from "../dsl/index.ts";

const pyEsc = esc.backslash("hex2", "u4", "u8", "oct3");
const pyStr = strSpec('"', "'").withTriple();
const pyFstr = pyStr.interp(interp.format({ nestedSpec: true })).escLits("{{", "}}");

export default codeLang({
  name: "py",
  aliases: ["python", "python3", "py3"],
  group: "scripting",
  extensions: ["py"],
  afterDot: "noSpace",
  rules: [
    // Python 3.12+ soft `type` alias statement (`type UserId = int`, `type Box[T] = list[T]`)
    rule(
      p.seq(
        p.lit("type").emit("kwd"),
        p.span(cs.ws, { min: 1 }),
        p.seq(p.char(cs.identStart), p.span(cs.identCont)).emit("type"),
        p.look(p.seq(p.span(cs.ws), p.choice("=", "["))),
      ),
      { atLineStart: true },
    ),
    lit(":=", "oper"),
    sigilIdent("@", { atLineStart: true, emit: "var" }),
    lit("@", "oper"),
  ],
  words: {
    keywords:
      "and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield",
    softKeywords: "match case",
    softKeywordKeepBefore: "([",
    types:
      "bool bytearray bytes complex dict float frozenset int list memoryview object range set slice str tuple type",
    constants: "True False None Ellipsis NotImplemented",
    typeAfter: "class",
    typeParams: "[]",
    typeParamRules: [
      string('"', { escape: pyEsc }),
      string("'", { escape: pyEsc }),
    ],
    funcAfter: "def",
    paramTypes: "colon",
    typeAfterArrow: true,
  },
  comments: { line: "#" },
  strings: [
    pyFstr.prefix(["f", "t"], { fold: true }).escape(pyEsc),
    pyFstr.prefix(["fr", "rf", "tr", "rt"], { fold: true }).escape(esc.skip),
    pyStr.prefix(["r", "rb", "br"], { fold: true }).escape(esc.skip),
    pyStr.prefix(["b", "u"], { fold: true }).escape(pyEsc),
    pyStr.escape(pyEsc),
  ],
  numberSuffix: p.char(cs.of("jJ")),
});
