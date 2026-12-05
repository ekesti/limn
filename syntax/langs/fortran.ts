import { codeLang, cs, esc, lit, number, p, rule, strSpec } from "../dsl/index.ts";

export default codeLang({
  name: "fortran",
  aliases: ["f90", "f95", "f03", "f77"],
  group: "systems",
  extensions: ["f90", "f95", "f03", "f08", "f", "for"],
  afterDot: false,
  dotLeadingNumber: false,
  words: {
    foldCase: true,
    keywords:
      "abstract allocatable allocate assign associate asynchronous backspace bind block call case class close common concurrent contains continue cycle data deallocate default deferred dimension do elemental else elseif elsewhere end endassociate endblock enddo endenum endforall endfunction endif endinterface endmodule endprogram endselect endsubroutine endtype endwhere entry enum enumerator equivalence error exit external final flush forall format function generic go goto if implicit import in include inout inquire intent interface intrinsic is module namelist none nopass null nullify only open operator optional out parameter pass pause pointer print private procedure program protected public pure read recursive result return rewind rewrite save select sequence stop submodule subroutine target then to type use value volatile wait where while write",
    types: "integer real double precision complex logical character",
  },
  comments: { line: "!" },
  strings: [
    strSpec('"', "'")
      .escape(esc.doubled)
      .extraRules([
        rule(p.seq("&", p.span(cs.ws), p.newline(), p.span(cs.ws), p.opt("&")).emit("esc")),
      ]),
  ],
  rules: [
    // Fixed-form column-1 comments (`C ...`, `c ...`, `* ...`)
    rule(
      p
        .seq(
          p.char(cs.of("Cc*")),
          p.choice(p.seq(p.char(cs.ws), p.span(cs.not("\n"))), p.atEol()),
        )
        .emit("cmnt"),
      { atLineStart: true },
    ),
    // Fortran double-precision exponents (1.0d-5, 2.5D+3, .5D-3, 1d6)
    rule(
      p
        .seq(
          p.choice(
            p.seq(p.span(cs.digit, { min: 1 }), p.opt(p.seq(".", p.span(cs.digit)))),
            p.seq(".", p.span(cs.digit, { min: 1 })),
          ),
          p.char(cs.of("dD")),
          p.opt(p.char(cs.of("+-"))),
          p.span(cs.digit, { min: 1 }),
        )
        .emit("num"),
    ),
    number({ dotLeading: true }),
    lit([".true.", ".false."], "const", { foldCase: true }),
    lit(
      [
        ".and.",
        ".or.",
        ".not.",
        ".eqv.",
        ".neqv.",
        ".eq.",
        ".ne.",
        ".lt.",
        ".le.",
        ".gt.",
        ".ge.",
      ],
      "oper",
      { foldCase: true },
    ),
  ],
});
