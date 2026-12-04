import { esc, bracketAttr, charLiteral, codeLang, cs, lit } from "../dsl/index.ts";

export default codeLang({
  name: "lean",
  aliases: ["lean4"],
  group: "functional",
  extensions: ["lean"],
  words: {
    keywords:
      "abbrev attribute axiom by calc class coinductive def deriving do else end example extends for fun have if import in inductive infix infixl infixr instance lemma let macro match mutual namespace noncomputable notation open partial postfix prefix private protected rec return section set_option show structure syntax tactic theorem try universe variable where with",
    types:
      "Bool Char Float Int IO List Nat Option Prop Result Sort String Subtype Type Unit UInt8 UInt16 UInt32 UInt64 USize Fin Array Except StateM",
    constants: "true false none some ok error sorry trivial rfl",
    cont: cs.identCont.union("'?!"),
    typeAfter: "structure inductive class",
    typeAfterArrow: true,
  },
  comments: { line: "--", block: ["/-", "-/"], nested: true },
  strings: [{ quote: '"', multiline: true, escape: esc.backslash("hex2", "u4", "u8") }],
  rules: (g, ctx) => [
    lit(":=", "oper"),
    bracketAttr(g, ctx, ["@["]),
    charLiteral({ prevNot: cs.identCont, escape: esc.backslash("hex2", "u4", "u8") }),
    lit("'", "punct"),
  ],
});
