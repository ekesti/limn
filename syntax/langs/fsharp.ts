import { codeLang, cs, lit, p, rule, sigilIdent, string } from "../dsl/index.ts";

export default codeLang({
  name: "fsharp",
  aliases: ["fs", "fsx", "fsi"],
  group: "clike",
  extensions: ["fs", "fsx", "fsi"],
  interpExpr: "brace",
  extend: (g, { interpExpr }) => {
    const fsInterp = g.interpString("fsInterp", {
      close: '"',
      multiline: true,
      exprOpener: "{",
      exprMode: interpExpr,
      escLits: ["{{", "}}"],
      backslashEscapes: true,
    });
    const fsInterpTriple = g.interpString("fsInterpTriple", {
      close: '"""',
      multiline: true,
      exprOpener: "{",
      exprMode: interpExpr,
      escLits: ["{{", "}}"],
    });
    const fsInterpRaw = g.interpString("fsInterpRaw", {
      close: '"',
      multiline: true,
      exprOpener: "{",
      exprMode: interpExpr,
      escLits: ['""', "{{", "}}"],
    });
    return [
      lit('$"""', "str", { trans: g.push(fsInterpTriple) }),
      lit(['$@"', '@$"'], "str", { trans: g.push(fsInterpRaw) }),
      lit('$"', "str", { trans: g.push(fsInterp) }),
    ];
  },
  words: {
    keywords:
      "abstract and as assert base begin class default delegate do done downcast downto elif else end exception extern finally for fun function global if in inherit inline interface internal lazy let match member module mutable namespace new not null of open or override private public rec return select static struct then to try type upcast use val void when while with yield async task seq",
    types:
      "bool byte sbyte int int16 int32 int64 uint uint16 uint32 uint64 float float32 decimal char string obj unit list array seq option result Result Option Async Task Map Set",
    constants: "true false null None Some Ok Error",
    cont: cs.identCont.union("'"),
    typeAfter: "type module namespace interface struct class",
    typeAfterArrow: true,
  },
  comments: { line: "//", block: ["(*", "*)"], nested: true },
  strings: [
    { quote: '"', triple: true, multiline: true, escape: "none" },
    { quote: '"', multiline: true, escape: "backslash" },
  ],
  extraRules: [
    string('"', { prefix: "@", multiline: true, escape: "doubled" }),
    rule(
      p.choice(
        p.seq(p.lit("'").emit("str"), p.look("\\"), p.escape().emit("esc"), p.lit("'").emit("str")),
        p.seq("'", p.notLook(p.char(cs.of("'\n\\"))), p.anyUtf8(), "'").emit("str"),
      ),
      { prevNot: cs.identCont },
    ),
    sigilIdent("'", { prevNot: cs.identCont, emit: "type" }),
    lit("'", "punct"),
  ],
});
