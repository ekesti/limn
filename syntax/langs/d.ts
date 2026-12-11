import {
  blockComment,
  codeLang,
  cs,
  esc,
  hexFloat,
  lit,
  p,
  sigilIdent,
  strSpec,
  words,
} from "../dsl/index.ts";

const dEsc = esc.backslash("hex2", "u4", "u8", "oct3");
const dAttrTable = words({
  kwd: "safe trusted system nogc property disable live",
});

export default codeLang({
  name: "d",
  aliases: ["dlang"],
  group: "systems",
  extensions: ["d", "di"],
  rules: [
    blockComment("/+", "+/", { nested: true }),
    hexFloat({ sep: "_", suffix: "fFLi" }),
    sigilIdent("@", { table: dAttrTable, emit: "var" }),
  ],
  words: {
    keywords:
      "abstract alias align asm assert auto body break case cast catch class const continue debug default delegate delete deprecated do else enum export extern final finally for foreach foreach_reverse function goto if immutable import in inout interface invariant is lazy macro mixin module new nothrow out override package pragma private protected public pure ref return scope shared static struct super switch synchronized template this throw try typedef typeid typeof union unittest version while with __gshared __traits __vector __parameters",
    types:
      "bool byte ubyte short ushort int uint long ulong cent ucent float double real ifloat idouble ireal cfloat cdouble creal char wchar dchar void string wstring dstring size_t ptrdiff_t noreturn Object Throwable Exception Error",
    constants:
      "true false null __FILE__ __FILE_FULL_PATH__ __MODULE__ __LINE__ __FUNCTION__ __PRETTY_FUNCTION__ __DATE__ __TIME__ __TIMESTAMP__ __VENDOR__ __VERSION__",
    typeAfter: "struct class interface enum union template mixin module import new cast",
    typeAliasAfter: "alias",
    typePathSep: ".",
    typeModifiers: "const immutable inout shared ref scope",
    typePrefixRules: [lit("*", "oper")],
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    strSpec("`").multiline(),
    strSpec('"').multiline().prefix(["r", "x"]),
    strSpec('"').multiline().escape(dEsc),
    strSpec("'").escape(dEsc),
  ],
  numberSuffix: p.choice(
    "UL",
    "Ul",
    "uL",
    "ul",
    "LU",
    "Lu",
    "lU",
    "lu",
    "U",
    "u",
    "L",
    "f",
    "F",
    "i",
  ),
});
