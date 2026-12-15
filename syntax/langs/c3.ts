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

const c3Esc = esc.backslash("hex2", "u4", "u8");
const c3CtKeywords = words({
  kwd: "if for foreach switch case default else endif endfor endswitch assert echo error include exec typeof sizeof alignof defined nameof stringify vaarg vacount vaconst vaexpr vasplat typefrom eval evaltype",
});

export default codeLang({
  name: "c3",
  group: "systems",
  extensions: ["c3", "c3i", "c3t"],
  dotLeadingNumber: false,
  rules: [
    blockComment("<*", "*>"),
    hexFloat({ sep: "_" }),
    sigilIdent("$", { table: c3CtKeywords, emit: "var" }),
    sigilIdent("@", { emit: "var" }),
    lit("::", "punct"),
    lit(["??", "?:", "=>"], "oper"),
  ],
  words: {
    keywords:
      "alias any asm assert attrdef bitstruct break case catch const continue def default defer do else enum extern fault fn for foreach foreach_r if import inline interface local macro module nextcase return static struct switch tlocal try union var while",
    types:
      "bool char ichar short ushort int uint long ulong int128 uint128 isz usz iptr uptr float double float16 float128 void anyfault typeid String ZString",
    constants: "true false null",
    typeAfter: "struct union enum bitstruct fault interface module import fn macro",
    typeAliasAfter: "def alias",
    typePathSep: "::",
    typePrefixRules: [lit(["*", "!"], "oper")],
    varAfter: "var const local tlocal",
    camelType: true,
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true },
  strings: [
    strSpec('"', "'", "`").multiline().prefix(["b64", "x"]),
    strSpec("`").multiline().escape(esc.doubled),
    strSpec('"').escape(c3Esc),
    strSpec("'").escape(c3Esc),
  ],
  numberSuffix: p.choice(
    "usz",
    "isz",
    "u128",
    "u64",
    "u32",
    "u16",
    "u8",
    "i128",
    "i64",
    "i32",
    "i16",
    "i8",
    "f64",
    "f32",
    "ul",
    "UL",
    "Ul",
    "uL",
    p.char(cs.of("uUlLfF")),
  ),
});
