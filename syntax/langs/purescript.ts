import { charLiteral, codeLang, cs, esc, lit, strSpec } from "../dsl/index.ts";

export default codeLang({
  name: "purescript",
  aliases: ["purs"],
  group: "functional",
  extensions: ["purs"],
  afterDot: "noSpace",
  words: {
    keywords:
      "ado as case class data derive do else forall foreign hiding if import in infix infixl infixr instance let module newtype nominal of phantom representational role then type where",
    types:
      "Int Number String Char Boolean Unit Array Effect Maybe Either Tuple Record Ordering Void Functor Applicative Monad Semigroup Monoid Foldable Traversable Eq Ord Show",
    constants: "true false Nothing Just Left Right LT EQ GT unit",
    cont: cs.identCont.union("'"),
    typeAfter: "data newtype type class instance",
    camelType: true,
  },
  comments: { line: "--", block: ["{-", "-}"], nested: true },
  strings: [
    strSpec('"').triple(),
    strSpec('"').escape(esc.backslash("hex2", "uBrace")),
  ],
  rules: [
    charLiteral({ prevNot: cs.identCont, escape: esc.backslash("hex2", "uBrace") }),
    lit(["::", "->", "<-", "=>", "<="], "oper"),
    lit("'", "punct"),
  ],
});
