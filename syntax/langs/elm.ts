import { charLiteral, codeLang, cs, esc, lit, p, rule, strSpec, words } from "../dsl/index.ts";

const ELM_DOT_UPPER = words({ const: "True False Nothing Just Ok Err LT EQ GT" });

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
    camelType: true,
  },
  comments: { line: "--", block: ["{-", "-}"], nested: true },
  strings: [strSpec('"').withTriple().escape(esc.backslash("uBrace"))],
  rules: [
    // Qualified constructors & types (`Maybe.Just`, `Json.Decode.Decoder`) before record `.field`
    rule(
      p.seq(
        p.lit(".").emit("punct"),
        p.seq(p.char(cs.upper), p.span(cs.identCont)).classify(ELM_DOT_UPPER, "type"),
      ),
    ),
    charLiteral({ prevNot: cs.identCont, escape: esc.backslash("uBrace") }),
    lit("'", "punct"),
  ],
});
