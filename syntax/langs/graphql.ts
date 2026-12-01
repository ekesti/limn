import { codeLang } from "../dsl/index.ts";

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
    { quote: '"', triple: true, escape: "backslash" },
    { quote: '"', escape: "backslash" },
  ],
  sigils: { prefixes: "$@" },
});
