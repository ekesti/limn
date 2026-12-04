import { esc, charLiteral, codeLang, cs, lit } from "../dsl/index.ts";

export default codeLang({
  name: "elm",
  group: "functional",
  extensions: ["elm"],
  afterDot: "noSpace",
  words: {
    keywords:
      "alias as case else exposing if import in infix infixl infixr let module of port then type where",
    types:
      "Bool Char Float Int String List Maybe Result Dict Set Array Tuple Order Never Cmd Sub Html Attribute Program",
    constants: "True False Nothing Just Ok Err LT EQ GT",
    cont: cs.identCont.union("'"),
    typeAfter: "type alias",
  },
  comments: { line: "--", block: ["{-", "-}"], nested: true },
  strings: [
    { quote: '"', triple: true, multiline: true, escape: esc.backslash("uBrace") },
    { quote: '"', escape: esc.backslash("uBrace") },
  ],
  rules: [
    charLiteral({ prevNot: cs.identCont, escape: esc.backslash("uBrace") }),
    lit("'", "punct"),
  ],
});
