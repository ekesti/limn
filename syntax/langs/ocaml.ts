import { esc, charLiteral, codeLang, cs, lit, p, rule, sigilIdent, string } from "../dsl/index.ts";

export default codeLang({
  name: "ocaml",
  aliases: ["ml", "mli"],
  group: "functional",
  extensions: ["ml", "mli"],
  afterDot: "noSpace",
  words: {
    keywords:
      "and as assert asr begin class constraint do done downto else end exception external for fun function functor if in include inherit initializer land lazy let lor lsl lsr lxor match method mod module mutable new nonrec object of open or private rec sig struct then to try type val virtual when while with",
    types:
      "int float bool char string bytes unit list array option result exn ref seq format",
    constants: "true false None Some Ok Error",
    cont: cs.identCont.union("'"),
    typeAfter: "type module exception class",
    camelType: true,
  },
  strings: [{ quote: '"', multiline: true, escape: esc.backslash("hex2", "uBrace", "oct3") }],
  numberSuffix: p.char(cs.of("lLn")),
  rules: (g) => {
    const mlComment = g.mode("mlComment");
    mlComment.defaultKind("cmnt").rules(
      lit("(*", "cmnt", { trans: g.push(mlComment) }),
      lit("*)", "cmnt", { trans: g.pop() }),
      string('"', { multiline: true, escape: esc.skip, emit: "cmnt" }),
    );
    return [
      lit("(*", "cmnt", { trans: g.push(mlComment) }),
      // OCaml quoted strings ({|...|}, {tag|...|tag})
      rule(
        p
          .delimited({
            open: "{",
            capture: p.span(cs.lower.union("_")),
            openAfter: "|",
            closePre: "|",
            closePost: "}",
          })
          .emit("str"),
      ),
      // OCaml attributes ([@inline], [@@deriving], [@@@warning]) and PPX extensions ([%test], [%%ext])
      sigilIdent("@@@", { cont: cs.identCont.union("."), prevIn: cs.of("["), emit: "var" }),
      sigilIdent("@@", { cont: cs.identCont.union("."), prevIn: cs.of("["), emit: "var" }),
      sigilIdent("@", { cont: cs.identCont.union("."), prevIn: cs.of("["), emit: "var" }),
      sigilIdent("%%", { cont: cs.identCont.union("."), prevIn: cs.of("["), emit: "var" }),
      sigilIdent("%", { cont: cs.identCont.union("."), prevIn: cs.of("["), emit: "var" }),
      // Character literal ('a', '\n', '\128') vs polymorphic type variable ('a, 'key)
      rule(p.seq("'", "\\", p.span(cs.digit, { min: 3, max: 3 }), "'").emit("str"), {
        prevNot: cs.identCont,
      }),
      charLiteral({ prevNot: cs.identCont, escape: esc.backslash("hex2", "uBrace", "oct3") }),
      sigilIdent("'", { prevNot: cs.identCont, emit: "type" }),
      // Polymorphic variant (`Tag)
      sigilIdent("`", { emit: "const" }),
      lit("'", "punct"),
    ];
  },
});
