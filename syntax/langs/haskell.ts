import { esc, charLiteral, codeLang, cs, lit, p, rule } from "../dsl/index.ts";

// Haskell 2010 §2.3 ASCII symbol chars; `--` adjacent to these is an operator, not a comment.
const HS_SYM = cs.of("!#$%&*+./<=>?@\\^|-~:");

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
    camelType: true,
  },
  comments: { block: ["{-", "-}"], nested: true },
  strings: [{ quote: '"', escape: esc.backslash("hex2", "oct3") }],
  rules: [
    // Haskell 2010 §2.3: `--` (or `---`, ...) starts a comment only when not adjacent to a symbol char (so `-->`, `!--`, `#---#` stay operators).
    rule(
      p
        .seq(
          "--",
          p.span(cs.of("-")),
          p.notLook(p.char(HS_SYM)),
          p.span(cs.not("\n")),
        )
        .emit("cmnt"),
      { prevNot: HS_SYM },
    ),
    // Character literal ('a', '\n', '\x1b', '\ESC') without swallowing identifier primes like x'
    rule(p.seq("'", "\\", p.span(cs.upper, { min: 2, max: 3 }), "'").emit("str"), {
      prevNot: cs.identCont,
    }),
    charLiteral({ prevNot: cs.identCont, escape: esc.backslash("hex2", "oct3") }),
    lit("::", "punct"),
    lit(["$", ":"], "oper"),
    lit("'", "punct"),
  ],
});
