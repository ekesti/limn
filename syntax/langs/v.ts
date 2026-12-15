import {
  bracketAttr,
  codeLang,
  esc,
  interp,
  lit,
  sigilIdent,
  strSpec,
} from "../dsl/index.ts";

const vEsc = esc.backslash("hex2", "u4", "u8", "oct3");

export default codeLang({
  name: "v",
  aliases: ["vlang"],
  group: "systems",
  extensions: ["vsh"],
  dotLeadingNumber: false,
  rules: (g, ctx) => [
    bracketAttr(g, ctx, ["@["]),
    sigilIdent("@", { emit: "const" }),
    lit([":=", "<-"], "oper"),
  ],
  words: {
    keywords:
      "as asm assert atomic break const continue defer else enum fn for go goto if import in interface is isreftype lock match module mut or pub return rlock select shared sizeof spawn static struct type typeof union unsafe volatile __global __offsetof",
    types:
      "bool byte char f32 f64 i8 i16 i32 i64 int isize rune string u8 u16 u32 u64 usize voidptr byteptr charptr any",
    constants: "true false nil none",
    typeAfter: "struct enum union interface is as",
    typeAliasAfter: "type",
    typePathSep: ".",
    typeModifiers: "mut shared",
    typePrefixRules: [lit(["&", "?", "!"], "oper")],
    funcAfter: "fn",
    varAfter: "const",
    camelType: true,
    genericCall: "[]",
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true },
  strings: [
    strSpec('"', "'").multiline().prefix("r"),
    strSpec('"', "'").multiline().prefix("c").escape(vEsc),
    strSpec('"', "'").multiline().interp(interp.dollar("${")).escape(vEsc),
  ],
});
