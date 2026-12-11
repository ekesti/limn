import {
  cs,
  defineLang,
  esc,
  ident,
  lineComment,
  lit,
  number,
  p,
  rule,
  sigil,
  string,
  words,
} from "../dsl/index.ts";

const TTL_ESC = esc.backslash("u4", "u8");
const PNAME_CONT = cs.identCont.union("-");
const PNAME_LOCAL_START = cs.identCont.union(":%");
const PNAME_LOCAL_CONT = cs.identCont.union("-:%");

const iriPat = p.seq("<", p.span(cs.not(cs.allWs, "<>\"{}|^`\\")), ">");

const datatypeNamePat = p.seq(
  p.opt(p.seq(p.char(cs.identStart), p.span(PNAME_CONT))),
  ":",
  p.opt(p.seq(p.char(PNAME_LOCAL_START), p.span(PNAME_LOCAL_CONT))),
);

const signedNumPat = p.seq(
  p.char(cs.of("+-")),
  p.choice(
    p.seq(p.span(cs.digit, { min: 1 }), p.opt(p.seq(".", p.span(cs.digit)))),
    p.seq(".", p.span(cs.digit, { min: 1 })),
  ),
  p.opt(p.seq(p.char(cs.of("eE")), p.opt(p.char(cs.of("+-"))), p.span(cs.digit, { min: 1 }))),
  p.wordEnd(),
);

const turtleWords = words({
  kwd: "a",
  const: "true false",
});

export default defineLang(
  {
    name: "turtle",
    aliases: ["ttl"],
    group: "data",
    extensions: ["ttl"],
  },
  (g) => {
    g.mode("root")
      .skipSpaces()
      .rules(
        lineComment("#"),
        string('"', { triple: true, multiline: true, escape: TTL_ESC }),
        string("'", { triple: true, multiline: true, escape: TTL_ESC }),
        string('"', { escape: TTL_ESC }),
        string("'", { escape: TTL_ESC }),
        // Typed literal datatype (`^^xsd:integer`, `^^<http://...>`)
        rule(
          p.seq(
            p.lit("^^").emit("oper"),
            p.choice(iriPat.emit("type"), datatypeNamePat.emit("type")),
          ),
        ),
        lit("^^", "oper"),
        // IRI reference (`<http://example.org/ns#>`, `<>`)
        rule(iriPat.emit("str")),
        // Turtle directives (`@prefix`, `@base`)
        rule(p.seq(p.choice("@prefix", "@base"), p.wordEnd(PNAME_CONT)).emit("kwd")),
        // Language tags (`@en`, `@zh-Hans`, `@en-US`)
        sigil("@", { start: cs.alpha, cont: cs.alnum.union("-"), emit: "prop" }),
        // Blank node label (`_:b0`)
        rule(p.seq("_:", p.char(cs.identCont), p.span(PNAME_CONT)).emit("var"), {
          prevNot: cs.identCont,
        }),
        // Prefixed name (`ex:Person`, `ex:`)
        rule(
          p.seq(
            p.seq(p.char(cs.identStart), p.span(PNAME_CONT)).emit("type"),
            p.lit(":").emit("punct"),
            p.opt(p.seq(p.char(PNAME_LOCAL_START), p.span(PNAME_LOCAL_CONT)).emit("prop")),
          ),
          { prevNot: cs.identCont },
        ),
        // Default-prefix name (`:local`, `:`)
        rule(
          p.seq(
            p.lit(":").emit("punct"),
            p.opt(p.seq(p.char(PNAME_LOCAL_START), p.span(PNAME_LOCAL_CONT)).emit("prop")),
          ),
          { prevNot: cs.identCont },
        ),
        // SPARQL-style directives (`PREFIX`, `BASE`)
        rule(
          p
            .seq(p.choice(p.litFold("prefix"), p.litFold("base")), p.wordEnd(PNAME_CONT))
            .emit("kwd"),
          { prevNot: cs.identCont },
        ),
        rule(signedNumPat.emit("num"), { prevNot: cs.identCont }),
        number({ dotLeading: true }),
        number(),
        ident({ table: turtleWords }),
        lit([";", ".", ",", "[", "]", "(", ")"], "punct"),
      );
  },
);
