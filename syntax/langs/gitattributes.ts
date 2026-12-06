import {
  cs,
  defineLang,
  esc,
  lineComment,
  lit,
  p,
  rule,
  STRICT_NUM,
  string,
  words,
} from "../dsl/index.ts";

const globBracketPat = p
  .limit(
    256,
    p.seq(
      "[",
      p.opt(p.char(cs.of("!^"))),
      p.opt("]"),
      p.repeat(
        p.choice(
          p.seq("[:", p.span(cs.alpha, { min: 1 }), ":]"),
          p.seq("\\", p.notLook(p.char(cs.nl)), p.anyUtf8()),
          p.span(cs.not("]\\[\r\n"), { min: 1 }),
          "[",
        ),
      ),
      "]",
    ),
  )
  .emit("oper");

const gitattrConsts = words({
  const: "true false auto lf crlf input",
});

const ATTR_CONT = cs.identCont.union(".-");
const attrNamePat = p.seq(p.char(cs.identCont), p.span(ATTR_CONT));
const attrValPat = p.choice(
  p.seq(STRICT_NUM, p.look(p.choice(p.atLimit(), p.char(cs.allWs)))).emit("num"),
  p.span(cs.nonSpace, { min: 1 }).classify(gitattrConsts, "str"),
);

export default defineLang(
  {
    name: "gitattributes",
    aliases: ["git-attributes"],
    group: "data",
    filenames: [".gitattributes"],
    extensions: ["gitattributes"],
  },
  (g) => {
    const lineStart = g.mode("lineStart");
    const pat = g.mode("pat");
    const attrs = g.mode("attrs");

    lineStart
      .skipSpaces()
      .onNewline(g.to(lineStart))
      .onDefault(g.toReconsume(pat))
      .rules(
        lineComment("#", { atLineStart: true }),
        // Macro definition: `[attr]binary -diff -merge -text`
        rule(
          p.seq(
            p.lit("[").emit("punct"),
            p.lit("attr").emit("kwd"),
            p.lit("]").emit("punct"),
            attrNamePat.emit("section"),
          ),
          { atLineStart: true, trans: g.to(attrs) },
        ),
        // C-quoted pattern path: `"path with spaces/*.txt" text`, `"caf\303\251/*.md" text`
        string('"', { escape: esc.backslash("oct3"), atLineStart: true, trans: g.to(attrs) }),
      );

    pat
      .onNewline(g.to(lineStart))
      .rules(
        rule(p.span(cs.ws, { min: 1 }), { trans: g.to(attrs) }),
        rule(p.seq("\\", p.notLook(p.char(cs.nl)), p.anyUtf8()).emit("esc")),
        rule(globBracketPat),
        lit(["**", "*", "?"], "oper"),
        lit("/", "punct"),
      );

    attrs
      .skipSpaces()
      .onNewline(g.to(lineStart))
      .rules(
        rule(p.seq(p.char(cs.of("-!")).emit("oper"), attrNamePat.emit("prop"))),
        rule(
          p.seq(
            attrNamePat.emit("prop"),
            p.opt(p.seq(p.lit("=").emit("oper"), p.opt(attrValPat))),
          ),
        ),
      );
  },
);
