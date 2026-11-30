import { codeLang, cs, p, rule } from "../dsl/index.ts";

export default codeLang({
  name: "fortran",
  aliases: ["f90", "f95", "f03", "f77"],
  group: "clike",
  extensions: ["f90", "f95", "f03", "f08", "f", "for"],
  words: {
    foldCase: true,
    keywords:
      "abstract allocatable allocate assign associate asynchronous backspace bind block call case class close common concurrent contains continue cycle data deallocate default deferred dimension do elemental else elseif elsewhere end endassociate endblock enddo endenum endforall endfunction endif endinterface endmodule endprogram endselect endsubroutine endtype endwhere entry enum enumerator equivalence error exit external final flush forall format function generic go goto if implicit import in include inout inquire intent interface intrinsic is module namelist none nopass null nullify only open operator optional out parameter pass pause pointer print private procedure program protected public pure read recursive result return rewind rewrite save select sequence stop submodule subroutine target then to type use value volatile wait where while write",
    types: "integer real double precision complex logical character",
  },
  comments: { line: "!" },
  strings: [
    { quote: '"', escape: "doubled" },
    { quote: "'", escape: "doubled" },
  ],
  extraRules: [
    // Fortran double-precision exponents (1.0d-5, 2.5D+3, 1d6)
    rule(
      p
        .seq(
          p.span(cs.digit, { min: 1 }),
          p.opt(p.seq(".", p.span(cs.digit))),
          p.char(cs.of("dD")),
          p.opt(p.char(cs.of("+-"))),
          p.span(cs.digit, { min: 1 }),
        )
        .emit("num"),
    ),
    rule(p.litFold(".true.").emit("const")),
    rule(p.litFold(".false.").emit("const")),
    rule(
      p
        .choice(
          ...[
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
          ].map((op) => p.litFold(op)),
        )
        .emit("oper"),
    ),
  ],
});
