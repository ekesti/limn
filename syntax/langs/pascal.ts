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
    funcAfter: "procedure function constructor destructor",
  },
  comments: { line: "//" },
  strings: [{ quote: "'", escape: esc.doubled }],
  rules: [
    lit(":=", "oper"),
    // Compiler directives ({$IFDEF DEBUG}, (*$MODE OBJFPC*))
    rule(p.seq("{$", p.until("}", { consumeClose: true })).emit("var")),
    rule(p.seq("(*$", p.until("*)", { consumeClose: true })).emit("var")),
    // Block comments ({ ... } and (* ... *), supporting ObjFPC nesting)
    blockComment("{", "}", { nested: true }),
    blockComment("(*", "*)", { nested: true }),
    // Hex ($FF_00) numeric literals
    rule(p.seq("$", p.span(cs.hex.union("_"), { min: 1 })).emit("num")),
    // Character codes (#13, #$0D, #&123, #%1010)
    rule(
      p
        .seq(
          "#",
          p.choice(
            p.seq("$", p.span(cs.hex.union("_"), { min: 1 })),
            p.seq("&", p.span(cs.of("01234567_"), { min: 1 })),
            p.seq("%", p.span(cs.of("01_"), { min: 1 })),
            p.span(cs.digit.union("_"), { min: 1 }),
          ),
        )
        .emit("str"),
    ),
  ],
});
