import { esc, bracketAttr, charLiteral, codeLang, cs, interp, lit, p, rule, sigilIdent, strSpec } from "../dsl/index.ts";

const leanEsc = esc.backslash("hex2", "u4", "u8");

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
  strings: [
    strSpec('"').prefix("s!").multiline().escape(leanEsc).interp(interp.format()),
    strSpec('"').multiline().escape(leanEsc),
  ],
  rules: (g, ctx) => [
    // Lean 4 raw strings (`r#"..."#`, `r##"..."##`)
    rule(
      p
        .delimited({
          open: "r",
          capture: p.span(cs.of("#"), { min: 1 }),
          openAfter: '"',
          closePre: '"',
        })
        .emit("str"),
      { prevNot: cs.identCont },
    ),
    // Lean 4 hash commands (`#eval`, `#check`, `#print`, `#reduce`)
    sigilIdent("#", { atLineStart: true, emit: "kwd" }),
    lit(":=", "oper"),
    bracketAttr(g, ctx, ["@["]),
    charLiteral({ prevNot: cs.identCont, escape: leanEsc }),
    lit("'", "punct"),
  ],
});
