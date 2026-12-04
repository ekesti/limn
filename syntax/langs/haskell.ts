import { esc, charLiteral, codeLang, cs, lit } from "../dsl/index.ts";

export default codeLang({
  name: "haskell",
  aliases: ["hs"],
  group: "functional",
  extensions: ["hs", "lhs"],
  afterDot: "noSpace",
  words: {
    keywords:
      "as case class data default deriving do else forall foreign hiding if import in infix infixl infixr instance let mdo module newtype of proc qualified rec then type where",
    types:
      "Bool Char Double Either Float Int Integer IO Maybe Ordering Rational String Word Void Functor Applicative Monad Semigroup Monoid Foldable Traversable Eq Ord Show Read Enum Bounded Num Integral Fractional Floating",
    constants: "True False Nothing Just Left Right LT EQ GT otherwise",
    cont: cs.identCont.union("'"),
    typeAfter: "data newtype type class instance",
  },
  comments: { line: "--", block: ["{-", "-}"], nested: true },
  strings: [{ quote: '"', escape: esc.backslash("hex2", "oct3") }],
  rules: [
    // Character literal ('a', '\n', '\x1b') without swallowing identifier primes like x'
    charLiteral({ prevNot: cs.identCont, escape: esc.backslash("hex2", "oct3") }),
    lit("'", "punct"),
  ],
});
