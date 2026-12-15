import { esc, codeLang, lit } from "../dsl/index.ts";

export default codeLang({
  name: "gleam",
  group: "functional",
  extensions: ["gleam"],
  dotLeadingNumber: false,
  rules: [lit("#(", "punct")],
  words: {
    keywords:
      "as assert case const echo else fn if import let opaque panic pub todo type use",
    types: "BitArray Bool Float Int List Option Result String UtfCodepoint",
    constants: "True False Ok Error Some None Nil",
    typeAfter: "type",
    camelType: true,
  },
  comments: { line: "//" },
  strings: [{ quote: '"', multiline: true, escape: esc.backslash("uBrace") }],
  sigils: { prefixes: "@" },
});
