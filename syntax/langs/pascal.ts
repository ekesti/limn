import { esc, blockComment, codeLang, cs, lit, p, rule } from "../dsl/index.ts";

export default codeLang({
  name: "pascal",
  aliases: ["pas", "delphi", "dpr"],
  group: "systems",
  extensions: ["pas", "pp", "dpr", "inc"],
  words: {
    foldCase: true,
    keywords:
      "and array as asm begin case class const constructor destructor dispinterface div do downto else end except exports file finalization finally for function goto if implementation in inherited initialization inline interface is label library mod not object of on or out packed procedure program property raise record repeat resourcestring set shl shr then threadvar to try type unit until uses var while with xor private protected public published override virtual abstract static overload reintroduce external forward",
    types:
      "boolean byte shortint smallint integer longint int64 word cardinal uint64 single double extended currency char ansichar widechar string shortstring ansistring widestring pointer variant",
    constants: "true false nil self result",
    typeAfter: "program unit class record interface object",
  },
  comments: { line: "//", block: ["(*", "*)"] },
  strings: [{ quote: "'", escape: esc.doubled }],
  rules: [
    lit(":=", "oper"),
    // Compiler directive ({$IFDEF DEBUG}, {$MODE OBJFPC})
    rule(p.seq("{$", p.until("}", { consumeClose: true })).emit("var")),
    // Brace block comment ({ ... })
    blockComment("{", "}"),
    // Hex ($FF) and char code (#13)
    rule(p.seq("$", p.span(cs.hex, { min: 1 })).emit("num")),
    rule(p.seq("#", p.span(cs.digit, { min: 1 })).emit("str")),
  ],
});
