import { esc, codeLang } from "../dsl/index.ts";

export default codeLang({
  name: "graphql",
  aliases: ["gql"],
  group: "data",
  extensions: ["graphql", "gql"],
  afterDot: false,
  words: {
    keywords:
      "directive enum extend fragment implements input interface mutation on query repeatable schema subscription type union",
    types: "Boolean Float ID Int String",
    constants: "true false null",
    typeAfter: "type interface input enum union implements",
  },
  comments: { line: "#" },
  strings: [
    { quote: '"', triple: true, escape: esc.backslash("u4", "uBrace") },
    { quote: '"', escape: esc.backslash("u4", "uBrace") },
  ],
  sigils: { prefixes: "$@" },
});
