import { codeLang, cs, esc, interp, lit, p, rule, sigilIdent, string, strSpec } from "../dsl/index.ts";

const pyEsc = esc.backslash("hex2", "u4", "u8", "oct3");
const pyStr = strSpec('"', "'").withTriple();
const pyFstr = pyStr.interp(interp.format({ nestedSpec: true })).escLits("{{", "}}");

const pyIdentPat = p.seq(p.char(cs.identStart), p.span(cs.identCont));
const pyStmtKwds = p.choice(
  "else",
  "try",
  "finally",
  "except",
  "if",
  "elif",
  "for",
  "while",
  "with",
  "class",
  "def",
  "match",
  "case",
  "lambda",
);

export default codeLang({
  name: "py",
  aliases: ["python", "python3", "py3", "starlark", "bzl", "bazel"],
  group: "scripting",
  filenames: ["build", "build.bazel", "workspace", "workspace.bazel"],
  extensions: ["py", "bzl", "bazel"],
  afterDot: "noSpace",
  rules: (g, ctx) => {
    const pyTypeAliasTail = g
      .mode("pyTypeAliasTail")
      .skipSpaces()
      .onNewline(g.pop())
      .onDefault(g.popReconsume())
      .rules(
        lit("[", "punct", { trans: g.push(ctx.typeParams!) }),
        lit("=", "oper", { trans: g.to(ctx.typeExpect!) }),
      );
    const pyBrace = g.mode("pyBrace");
    ctx.inheritRoot(pyBrace, {
      prefix: [
        lit("}", "punct", { trans: g.pop() }),
        rule(
          p.seq(
            p.notLook(p.seq(pyStmtKwds, p.notLook(p.char(cs.identCont)))),
            pyIdentPat.emit("var"),
            p.look(p.seq(p.span(cs.ws), ":", p.notLook("="))),
          ),
          { atLineStart: true },
        ),
      ],
    });
    const pyAnnotColon = g
      .mode("pyAnnotColon")
      .skipSpaces()
      .onNewline(g.pop())
      .onDefault(g.popReconsume())
      .rules(lit(":", "punct", { trans: g.to(ctx.typeExpect!) }));

    return [
      // Python 3.12+ soft `type` alias statement (`type UserId = int`, `type Box[T] = list[T]`)
      rule(
        p.seq(
          p.lit("type").emit("kwd"),
          p.span(cs.ws, { min: 1 }),
          pyIdentPat.emit("type"),
          p.look(p.seq(p.span(cs.ws), p.choice("=", "["))),
        ),
        { atLineStart: true, trans: g.push(pyTypeAliasTail) },
      ),
      // PEP 526 variable/attribute annotation at line start (`x: Foo[Bar]`, `x: Foo | Bar = ...`)
      rule(
        p.seq(
          p.notLook(p.seq(pyStmtKwds, p.notLook(p.char(cs.identCont)))),
          pyIdentPat.emit("var"),
          p.look(p.seq(p.span(cs.ws), ":", p.notLook("="))),
        ),
        { atLineStart: true, trans: g.push(pyAnnotColon) },
      ),
      lit("{", "punct", { trans: g.push(pyBrace) }),
      lit(":=", "oper"),
      sigilIdent("@", { atLineStart: true, emit: "var" }),
      lit("@", "oper"),
    ];
  },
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
    typePathSep: ".",
    typeBinOps: ["|"],
    typeParamRules: [
      string('"', { escape: pyEsc }),
      string("'", { escape: pyEsc }),
    ],
    funcAfter: "def",
    paramTypes: "colon",
    typeAfterArrow: true,
    camelType: true,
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
