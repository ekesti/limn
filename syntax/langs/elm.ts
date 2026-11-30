import { codeLang, cs, lit, p, rule } from "../dsl/index.ts";

export default codeLang({
  name: "elm",
  group: "clike",
  extensions: ["elm"],
  words: {
    keywords:
      "alias as case else exposing if import in infix infixl infixr let module of port then type where",
    types:
      "Bool Char Float Int String List Maybe Result Dict Set Array Tuple Order Never Cmd Sub Html Attribute Program",
    constants: "True False Nothing Just Ok Err LT EQ GT",
    typeAfter: "type alias",
    typeAfterArrow: true,
  },
  comments: { line: "--", block: ["{-", "-}"], nested: true },
  strings: [
    { quote: '"', triple: true, multiline: true, escape: "backslash" },
    { quote: '"', escape: "backslash" },
  ],
  extraRules: [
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
