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

const BIB_ENTRY_TYPES = words({
  foldCase: true,
  kwd: "article book booklet inbook incollection inproceedings conference manual mastersthesis misc phdthesis proceedings techreport unpublished online dataset software mvbook collection mvcollection reference mvreference report thesis patent periodical",
});

const BIB_MONTHS = words({
  foldCase: true,
  const: "jan feb mar apr may jun jul aug sep oct nov dec",
});

const BIB_FIELD_CONT = cs.identCont.union("-:");

export default defineLang(
  {
    name: "bibtex",
    aliases: ["bib"],
    group: "docs",
    extensions: ["bib"],
  },
  (g) => {
    const root = g.mode("root");
    const afterEntry = g.mode("afterEntry");
    const afterSpecial = g.mode("afterSpecial");
    const citeKey = g.mode("citeKey");
    const entryBody = g.mode("entryBody");

    root.skipSpaces().rules(
      lineComment("%"),
      // @comment{...} block comment
      rule(
        p.seq(
          p.litFold("@comment").emit("kwd"),
          p.notLook(p.char(cs.alpha)),
          p.span(cs.ws),
          p.lit("{").emit("punct"),
          p.balanced("{", "}", {
            skip: p.seq("\\", p.anyUtf8()),
            body: { emit: "cmnt" },
            closeKind: "punct",
          }),
        ),
      ),
      // @string{...} and @preamble{...} have no citekey
      rule(
        p.seq(
          p.choice(p.litFold("@string"), p.litFold("@preamble")).emit("kwd"),
          p.notLook(p.char(cs.alpha)),
        ),
        { trans: g.push(afterSpecial) },
      ),
      // Standard & custom @entryType{citekey, ...}
      sigil("@", {
        start: cs.alpha,
        cont: cs.alnum,
        table: BIB_ENTRY_TYPES,
        emit: "kwd",
        trans: g.push(afterEntry),
      }),
    );

    afterSpecial
      .skipSpaces()
      .onDefault(g.popReconsume())
      .rules(
        lit("{", "punct", { trans: g.to(entryBody) }),
        lit("(", "punct", { trans: g.to(entryBody) }),
      );

    afterEntry
      .skipSpaces()
      .onDefault(g.popReconsume())
      .rules(
        lit("{", "punct", { trans: g.to(citeKey) }),
        lit("(", "punct", { trans: g.to(citeKey) }),
      );

    citeKey
      .skipSpaces()
      .onNewline(g.to(entryBody))
      .onDefault(g.toReconsume(entryBody))
      .rules(
        lit(["}", ")"], "punct", { trans: g.pop() }),
        lit(",", "punct", { trans: g.to(entryBody) }),
        rule(p.span(cs.not(cs.allWs, ",{}"), { min: 1 }).emit("section"), {
          trans: g.to(entryBody),
        }),
      );

    entryBody.skipSpaces().rules(
      lineComment("%"),
      lit(["}", ")"], "punct", { trans: g.pop() }),
      lit(",", "punct"),
      lit(["=", "#"], "oper"),
      // Balanced {...} field value (supports nested braces like {LaTeX})
      rule(
        p.seq(
          p.lit("{").emit("punct"),
          p.balanced("{", "}", {
            skip: p.seq("\\", p.anyUtf8()),
            body: { emit: "str" },
            closeKind: "punct",
          }),
        ),
      ),
      // Quoted "..." field value
      string('"', { multiline: true, escape: esc.backslash() }),
      // Field name before `=`
      rule(
        p.seq(
          p.seq(p.char(cs.identStart), p.span(BIB_FIELD_CONT)).emit("prop"),
          p.look(p.seq(p.span(cs.ws), "=")),
        ),
      ),
      number(),
      // Month macros (jan..dec) and @string references
      ident({
        start: cs.identStart,
        cont: cs.hyphenIdent,
        table: BIB_MONTHS,
        fallback: "var",
      }),
    );
  },
);
