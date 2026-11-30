import { codeLang, type LangSpec } from "../tools/compiler/dsl/index.ts";

const graphqlLang: LangSpec = codeLang({
  name: "graphql",
  aliases: ["gql"],
  group: "data",
  extensions: ["graphql", "gql"],
  keywords:
    "directive enum extend fragment implements input interface mutation on query repeatable schema subscription type union",
  types: "Boolean Float ID Int String",
  constants: "true false null",
  typeAfterKeywords: "type interface input enum union implements",
  lineComments: ["#"],
  quotes: '"',
  tripleQuotes: '"',
  stringEscapes: true,
  prefixIdent: { prefixes: "$@" },
});

export default graphqlLang;
