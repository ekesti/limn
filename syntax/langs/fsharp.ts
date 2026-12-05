import { charLiteral, codeLang, cs, esc, interp, lit, p, rule, sigilIdent, strSpec } from "../dsl/index.ts";

const fsEsc = esc.backslash("hex2", "u4", "u8");
const fsInterp = strSpec('"').interp(interp.format()).escLits("{{", "}}");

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
    strSpec('"').triple().prefix("$$").interp(interp.format({ braces: 2 })).escLits("{{{{", "}}}}"),
    fsInterp.triple().prefix("$"),
    fsInterp.prefix(["$@", "@$"]).multiline().escape(esc.doubled),
    fsInterp.prefix("$").multiline().escape(fsEsc),
    strSpec('"').prefix("@").multiline().escape(esc.doubled),
    strSpec('"').triple().multiline(),
    strSpec('"').multiline().escape(fsEsc),
  ],
  numberSuffix: p.choice("uy", "us", "ul", "UL", "un", "lf", p.char(cs.of("uyslLIfFmMn"))),
  rules: [
    // Double-backtick identifiers (``my func``)
    rule(
      p
        .seq(
          "``",
          p.repeat(p.choice(p.span(cs.not("`\n"), { min: 1 }), p.seq("`", p.notLook("`")))),
          "``",
        )
        .emit("var"),
    ),
    // F# 3-digit decimal char escape (`'\032'`)
    rule(p.seq("'", "\\", p.span(cs.digit, { min: 3, max: 3 }), "'").emit("str"), {
      prevNot: cs.identCont,
    }),
    charLiteral({ prevNot: cs.identCont, escape: esc.backslash("hex2", "u4", "u8") }),
    sigilIdent("'", { prevNot: cs.identCont, emit: "type" }),
    lit("'", "punct"),
  ],
});
