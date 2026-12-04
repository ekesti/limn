import { codeLang, type CodeStringSpec, cs, esc, interp, lit, p, sigilIdent } from "../dsl/index.ts";

function pyStrings(
  prefix: CodeStringSpec["prefix"],
  escape: CodeStringSpec["escape"],
  isInterp?: boolean,
): CodeStringSpec[] {
  const base: Omit<CodeStringSpec, "quote" | "triple" | "prefix"> = isInterp
    ? {
        escape,
        interp: interp.format({ nestedSpec: true }),
        escLits: ["{{", "}}"],
      }
    : { escape };
  return [
    { quote: '"', triple: true, prefix, ...base },
    { quote: "'", triple: true, prefix, ...base },
    { quote: '"', prefix, ...base },
    { quote: "'", prefix, ...base },
  ];
}

export default codeLang({
  name: "py",
  aliases: ["python", "python3", "py3"],
  group: "scripting",
  extensions: ["py"],
  afterDot: "noSpace",
  rules: [lit(":=", "oper"), sigilIdent("@", { emit: "var" }), lit("@", "oper")],
  words: {
    keywords:
      "and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield",
    softKeywords: "match case",
    softKeywordKeepBefore: "-[(",
    types:
      "bool bytearray bytes complex dict float frozenset int list memoryview object range set slice str tuple type",
    constants: "True False None Ellipsis NotImplemented",
    typeAfter: "class",
    funcAfter: "def",
    typeAfterArrow: true,
  },
  comments: { line: "#" },
  strings: [
    ...pyStrings({ text: "f", fold: true }, esc.backslash("hex2", "u4", "u8", "oct3"), true),
    ...pyStrings({ text: ["fr", "rf"], fold: true }, esc.skip, true),
    ...pyStrings({ text: ["r", "rb", "br"], fold: true }, esc.skip),
    ...pyStrings({ text: ["b", "u"], fold: true }, esc.backslash("hex2", "u4", "u8", "oct3")),
    ...pyStrings(undefined, esc.backslash("hex2", "u4", "u8", "oct3")),
  ],
  numberSuffix: p.char(cs.of("jJ")),
});
