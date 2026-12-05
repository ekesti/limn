import { codeLang, cs, esc, p, rule, sigilIdent, strSpec } from "../dsl/index.ts";

export default codeLang({
  name: "sparql",
  aliases: ["rq"],
  group: "data",
  extensions: ["rq", "sparql"],
  afterDot: false,
  words: {
    foldCase: true,
    keywords:
      "add all as asc ask base bind by clear construct copy count create data default delete desc describe distinct drop exists filter from graph group having in insert limit load minus move named not offset optional order prefix reduced select service silent to undef union using values where with abs avg bound ceil coalesce concat contains datatype day encode_for_uri floor group_concat hours if isblank isiri isliteral isnumeric isuri lang langmatches lcase max md5 min minutes month now rand regex replace round sameTerm sample seconds sha1 sha256 sha384 sha512 str strafter strbefore strdt strends strlang strlen strstarts struuid substr sum timezone tz ucase uri uuid year",
    constants: "true false a",
  },
  comments: { line: "#" },
  strings: [strSpec('"', "'").withTriple().escape(esc.backslash("u4", "u8"))],
  sigils: { prefixes: "?$" },
  rules: [
    // IRI reference (<http://example.org/ns#>) without swallowing comparisons like ?x<10&&?y>5
    rule(
      p
        .seq(
          "<",
          p.notLook(p.char(cs.digit)),
          p.span(cs.not(cs.allWs, "<>\"{}|^`\\"), { min: 1 }),
          ">",
        )
        .emit("str"),
      { prevNot: cs.identCont.union(")]") },
    ),
    // Prefixed IRI name (`schema:Service`, `ex:name`, `:Order`) without matching local names as keywords
    rule(
      p.seq(
        p.opt(p.seq(p.char(cs.identStart), p.span(cs.identCont.union("-"))).emit("var")),
        p.lit(":").emit("punct"),
        p.seq(p.char(cs.identCont), p.span(cs.identCont.union("-"))).emit("var"),
      ),
    ),
    // Language tag (@en, @zh-CN)
    sigilIdent("@", { cont: cs.identCont.union("-"), emit: "const" }),
  ],
});
