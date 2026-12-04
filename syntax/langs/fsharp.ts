import { esc, charLiteral, codeLang, cs, lit, p, rule, sigilIdent } from "../dsl/index.ts";

export default codeLang({
  name: "fsharp",
  aliases: ["fs", "fsx", "fsi"],
  group: "functional",
  extensions: ["fs", "fsx", "fsi"],
  words: {
    keywords:
      "abstract and as assert base begin class default delegate do done downcast downto elif else end exception extern finally for fun function global if in inherit inline interface internal lazy let match member module mutable namespace new not of open or override private public rec return select static struct then to try type upcast use val void when while with yield async task",
    types:
      "bool byte sbyte int int16 int32 int64 uint uint16 uint32 uint64 float float32 decimal char string obj unit list array seq option result Result Option Async Task Map Set",
    constants: "true false null None Some Ok Error",
    cont: cs.identCont.union("'"),
    typeAfter: "type module namespace interface struct class",
  },
  comments: { line: "//", block: ["(*", "*)"], nested: true },
  strings: [
    {
      quote: '"',
      triple: true,
      prefix: "$",
      interp: { open: "{", formatSpec: true },
      escLits: ["{{", "}}"],
    },
    {
      quote: '"',
      prefix: ["$@", "@$"],
      multiline: true,
      escape: esc.doubled,
      interp: { open: "{", formatSpec: true },
      escLits: ["{{", "}}"],
    },
    {
      quote: '"',
      prefix: "$",
      multiline: true,
      escape: esc.backslash("hex2", "u4", "u8"),
      interp: { open: "{", formatSpec: true },
      escLits: ["{{", "}}"],
    },
    { quote: '"', prefix: "@", multiline: true, escape: esc.doubled },
    { quote: '"', triple: true, multiline: true, escape: esc.none },
    { quote: '"', multiline: true, escape: esc.backslash("hex2", "u4", "u8") },
  ],
  numberSuffix: p.choice("uy", "us", "ul", "UL", "lf", p.char(cs.of("uyslLIfFmM"))),
  rules: [
    // Double-backtick identifiers (``my func``)
    rule(
      p
        .seq(
          "``",
          p.repeat(p.choice(p.span(cs.not("`\n"), { min: 1 }), p.seq("`", p.notLook("`")))),
          "``",
        )
        .emit("plain"),
    ),
    charLiteral({ prevNot: cs.identCont, escape: esc.backslash("hex2", "u4", "u8") }),
    sigilIdent("'", { prevNot: cs.identCont, emit: "type" }),
    lit("'", "punct"),
  ],
});
