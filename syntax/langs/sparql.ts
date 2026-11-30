import { codeLang, cs, p, rule, sigilIdent } from "../dsl/index.ts";

export default codeLang({
  name: "sparql",
  aliases: ["rq"],
  group: "data",
  extensions: ["rq", "sparql"],
  words: {
    foldCase: true,
    keywords:
      "add all as asc ask base bind by clear construct copy count create data default delete desc describe distinct drop exists filter from graph group having in insert limit load minus move named not offset optional order prefix reduced select service silent to undef union using values where with abs avg bound ceil coalesce concat contains datatype day encode_for_uri floor group_concat hours if isblank isiri isliteral isnumeric isuri lang langmatches lcase max md5 min minutes month now rand regex replace round sameTerm sample seconds sha1 sha256 sha384 sha512 str strafter strbefore strdt strends strlang strlen strstarts struuid substr sum timezone tz ucase uri uuid year",
    constants: "true false a",
  },
  comments: { line: "#" },
  strings: [
    { quote: '"', triple: true, multiline: true, escape: "backslash" },
    { quote: "'", triple: true, multiline: true, escape: "backslash" },
    { quote: '"', escape: "backslash" },
    { quote: "'", escape: "backslash" },
  ],
  extraRules: [
    // IRI reference (<http://example.org/ns#>) without swallowing comparisons like ?x<10&&?y>5
    rule(
      p
        .seq(
          "<",
          p.notLook(p.char(cs.digit)),
          p.span(cs.not(" \t\r\n<>\"{}|^`\\"), { min: 1 }),
          ">",
        )
        .emit("str"),
      { prevNot: cs.identCont.union(")]") },
    ),
    // Query variables (?x, $x)
    sigilIdent("?", { emit: "var" }),
    sigilIdent("$", { emit: "var" }),
    // Language tag (@en, @zh-CN)
    sigilIdent("@", { cont: cs.identCont.union("-"), emit: "const" }),
  ],
});
