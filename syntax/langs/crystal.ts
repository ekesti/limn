import {
  codeLang,
  cs,
  esc,
  interp,
  lit,
  p,
  pairedDelimBody,
  rule,
  sigilIdent,
  strSpec,
} from "../dsl/index.ts";

const CR_CONT = cs.identCont.union("?!");
const crEsc = esc.backslash("hex2", "u4", "uBrace", "oct3");

export default codeLang({
  name: "crystal",
  aliases: ["cr"],
  group: "app",
  extensions: ["cr"],
  dotLeadingNumber: false,
  rules: [
    lit(["{{", "}}", "{%", "%}"], "punct"),
    rule(
      p.seq("%", p.opt(p.char(cs.of("qQwWirx"))), pairedDelimBody()).emit("str"),
      { prevNot: cs.identCont.union(")]}") },
    ),
    lit("::", "punct"),
    sigilIdent(":", { cont: CR_CONT, prevNot: cs.identCont, emit: "const" }),
    sigilIdent("@@", { cont: CR_CONT, emit: "var" }),
    sigilIdent("@", { cont: CR_CONT, emit: "var" }),
  ],
  words: {
    keywords:
      "abstract alias annotation as as? asm begin break case class def do else elsif end ensure enum extend for fun if in include instance_sizeof is_a? lib macro module next of offsetof out pointerof private protected require rescue responds_to? return select self sizeof struct super then type typeof uninitialized union unless until verbatim when while with yield",
    types:
      "Bool Char Float32 Float64 Int8 Int16 Int32 Int64 Int128 UInt8 UInt16 UInt32 UInt64 UInt128 Nil NoReturn Number Object Pointer Proc Range Regex Set Slice StaticArray String Struct Symbol Tuple Union Value Void Array Hash",
    constants: "true false nil",
    cont: CR_CONT,
    typeAfter: "class struct module enum union lib annotation include extend as as? is_a? of",
    typeAliasAfter: "alias",
    typePathSep: "::",
    typeBinOps: ["|"],
    funcAfter: "def macro fun",
    paramTypes: "colon-return",
    camelType: true,
    checks: [
      {
        when: "beforeTable",
        match: p.seq(":", p.notLook(":")),
        emit: "prop",
        noSpace: true,
      },
    ],
  },
  comments: { line: "#" },
  strings: [
    strSpec('"').multiline().interp(interp.expr("#{")).escape(crEsc),
    strSpec("'").escape(crEsc),
  ],
  numberSuffix: p.seq(
    p.opt("_"),
    p.choice(
      p.seq(p.char(cs.of("iu")), p.choice("128", "64", "32", "16", "8")),
      p.seq("f", p.choice("64", "32")),
    ),
  ),
});
