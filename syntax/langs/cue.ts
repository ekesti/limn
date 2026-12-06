import {
  codeLang,
  cs,
  esc,
  interp,
  p,
  rule,
  sigilIdent,
  strSpec,
} from "../dsl/index.ts";

const cueEsc = esc.backslash("hex2", "u4", "u8", "oct3");
const cueInterp = strSpec().escape(cueEsc).interp(interp.expr("\\("));

export default codeLang({
  name: "cue",
  group: "data",
  extensions: ["cue"],
  rules: (g, ctx) => {
    const makeExtStr = (
      name: string,
      hashes: number,
      quote: '"' | "'",
      triple: boolean,
    ) => {
      const h = Array<string>(hashes).fill("#");
      const q = triple ? [quote, quote, quote] : [quote];
      const mode = g
        .mode(name)
        .defaultKind("str")
        .onNewline(triple ? g.stay() : g.pop())
        .rules(
          rule(p.seq("\\", ...h, "(").emit("kwd"), { trans: g.push(ctx.interpExpr!) }),
          rule(p.seq("\\", ...h, p.char(cs.not("(\n"))).emit("esc")),
          rule(p.seq(...q, ...h).emit("str"), { trans: g.pop() }),
        );
      return rule(p.seq(...h, ...q).emit("str"), { trans: g.push(mode) });
    };

    return [
      // Bottom literal `_|_`
      rule(p.seq("_", "|", "_").emit("const"), { prevNot: cs.identCont }),
      // 3+ `#` extended raw strings/bytes (###"..."###, ###"""..."""###, etc.)
      rule(
        p
          .delimited({
            capture: p.span(cs.of("#"), { min: 3 }),
            openAfter: '"""',
            closePre: '"""',
          })
          .emit("str"),
      ),
      rule(
        p
          .delimited({
            capture: p.span(cs.of("#"), { min: 3 }),
            openAfter: '"',
            closePre: '"',
          })
          .emit("str"),
      ),
      rule(
        p
          .delimited({
            capture: p.span(cs.of("#"), { min: 3 }),
            openAfter: "'''",
            closePre: "'''",
          })
          .emit("str"),
      ),
      rule(
        p
          .delimited({
            capture: p.span(cs.of("#"), { min: 3 }),
            openAfter: "'",
            closePre: "'",
          })
          .emit("str"),
      ),
      // 2-# extended strings/bytes with `\##(...)` interpolation and `\##<char>` escapes
      makeExtStr("cueExt2RawDbl", 2, '"', true),
      makeExtStr("cueExt2Dbl", 2, '"', false),
      makeExtStr("cueExt2RawSgl", 2, "'", true),
      makeExtStr("cueExt2Sgl", 2, "'", false),
      // 1-# extended strings/bytes with `\#(...)` interpolation and `\#<char>` escapes
      makeExtStr("cueExt1RawDbl", 1, '"', true),
      makeExtStr("cueExt1Dbl", 1, '"', false),
      makeExtStr("cueExt1RawSgl", 1, "'", true),
      makeExtStr("cueExt1Sgl", 1, "'", false),
      // Definitions `#Def` and hidden definitions `_#HiddenDef`
      rule(
        p.seq(p.opt("_"), "#", p.ident(cs.identStart, cs.identCont)).emit("type"),
        { prevNot: cs.identCont },
      ),
      // Field/package attributes `@json(...)`, `@tag(...)`
      sigilIdent("@", { emit: "kwd" }),
    ];
  },
  words: {
    keywords: "package import let for in if else div mod quo rem",
    types:
      "string bytes int float number bool int8 int16 int32 int64 int128 uint uint8 uint16 uint32 uint64 uint128 rune byte float32 float64",
    constants: "true false null",
    checks: [
      {
        when: "beforeTable",
        match: p.seq(p.opt(p.char(cs.of("?!"))), p.span(cs.ws), ":"),
        emit: "prop",
        noSpace: true,
      },
    ],
  },
  comments: { line: "//" },
  strings: [cueInterp.quotes('"', "'").withTriple()],
  numberSuffix: p.seq(p.char(cs.of("KMGTP")), p.opt("i")),
});
