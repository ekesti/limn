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
  words,
} from "../dsl/index.ts";

const poWords = words({
  kwd: "msgctxt msgid msgid_plural msgstr",
});

const PO_ESC = esc.backslash("hex2", "u4", "oct3");

const poPrintfSpec = p
  .seq(
    "%",
    p.opt(
      p.choice(
        p.seq("(", p.span(cs.not(")\"\n\\"), { min: 1, max: 64 }), ")"),
        p.seq(p.span(cs.digit, { min: 1, max: 8 }), "$"),
      ),
    ),
    p.span(cs.of("+- #0'")),
    p.opt(p.choice("*", p.span(cs.digit, { min: 1, max: 8 }))),
    p.opt(p.seq(".", p.choice("*", p.span(cs.digit, { max: 8 })))),
    p.opt(p.choice("hh", "ll", p.char(cs.of("hljztL")))),
    p.char(cs.of("diuoxXfFeEgGaAcspnSr")),
  )
  .emit("esc");

const poBraceSpec = p
  .seq(
    "{",
    p.opt(p.seq(p.char(cs.alnum.union("_:!")), p.span(cs.not("}\"\n\\{"), { max: 63 }))),
    "}",
  )
  .emit("esc");

export default defineLang(
  {
    name: "po",
    aliases: ["pot", "gettext"],
    group: "data",
    extensions: ["po", "pot"],
  },
  (g) => {
    const root = g.mode("root");
    const poStr = g.mode("poStr");

    root.skipSpaces().rules(
      lineComment("#"),
      lit('"', "str", { trans: g.push(poStr) }),
      ident({ table: poWords }),
      number(),
      lit(["[", "]"], "punct"),
    );

    poStr
      .defaultKind("str")
      .onNewline(g.pop())
      .rules(
        lit('"', "str", { trans: g.pop() }),
        rule(p.escape(PO_ESC).emit("esc")),
        lit(["%%", "{{", "}}"], "esc"),
        rule(poPrintfSpec),
        rule(poBraceSpec),
      );
  },
);
