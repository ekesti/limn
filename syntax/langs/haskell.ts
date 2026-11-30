import { codeLang, cs, lit, p, rule } from "../dsl/index.ts";

export default codeLang({
  name: "haskell",
  aliases: ["hs"],
  group: "clike",
  extensions: ["hs", "lhs"],
  words: {
    keywords:
      "as case class data default deriving do else forall foreign hiding if import in infix infixl infixr instance let mdo module newtype of proc qualified rec then type where",
    types:
      "Bool Char Double Either Float Int Integer IO Maybe Ordering Rational String Word Void Functor Applicative Monad Semigroup Monoid Foldable Traversable Eq Ord Show Read Enum Bounded Num Integral Fractional Floating",
    constants: "True False Nothing Just Left Right LT EQ GT otherwise",
    cont: cs.identCont.union("'"),
    typeAfter: "data newtype type class instance",
    typeAfterArrow: true,
  },
  comments: { line: "--", block: ["{-", "-}"], nested: true },
  strings: [{ quote: '"', escape: "backslash" }],
  extraRules: [
    // Character literal ('a', '\n', '\x1b') without swallowing identifier primes like x'
    rule(
      p.choice(
        p.seq(p.lit("'").emit("str"), p.look("\\"), p.escape().emit("esc"), p.lit("'").emit("str")),
        p.seq("'", p.notLook(p.char(cs.of("'\n\\"))), p.anyUtf8(), "'").emit("str"),
      ),
      { prevNot: cs.identCont },
    ),
    lit("'", "punct"),
  ],
});
