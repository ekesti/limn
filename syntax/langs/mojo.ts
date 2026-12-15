import { codeLang, esc, lit, sigilIdent, strSpec } from "../dsl/index.ts";

const mojoEsc = esc.backslash("hex2", "u4", "u8", "oct3");
const mojoStr = strSpec('"', "'").withTriple();

export default codeLang({
  name: "mojo",
  group: "scripting",
  extensions: ["mojo"],
  afterDot: "noSpace",
  rules: [
    lit(":=", "oper"),
    sigilIdent("@", { atLineStart: true, emit: "kwd" }),
    lit("@", "oper"),
  ],
  words: {
    keywords:
      "alias and as assert async await borrowed break capturing class comptime continue def del elif else except finally fn for from global if import in inout is lambda let match mut nonlocal not or out owned pass raise raises read ref return struct trait try var while with yield",
    types:
      "Bool Int Int8 Int16 Int32 Int64 UInt UInt8 UInt16 UInt32 UInt64 Float16 Float32 Float64 SIMD DType String StringLiteral List Dict Set Tuple Optional Variant Pointer UnsafePointer OwnedPointer Arc AnyType Copyable Movable",
    constants: "True False None",
    typeAfter: "struct trait class",
    typeAliasAfter: "alias",
    typeParams: "[]",
    typePathSep: ".",
    typeBinOps: ["|"],
    typeModifiers: "borrowed inout owned read mut ref out",
    funcAfter: "fn def",
    paramTypes: "colon",
    typeAfterArrow: true,
    varAfter: "var let",
    varTyped: true,
    camelType: true,
  },
  comments: { line: "#" },
  strings: [
    mojoStr.prefix("r", { fold: true }).escape(esc.skip),
    mojoStr.escape(mojoEsc),
  ],
});
