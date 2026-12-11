import { codeLang, cs, esc, p, rule } from "../dsl/index.ts";

export default codeLang({
  name: "applescript",
  group: "scripting",
  extensions: ["applescript", "scpt"],
  afterDot: false,
  words: {
    foldCase: true,
    keywords:
      "about above after against and apart around as aside at back before beginning behind below beneath beside between but by considering contain contains continue copy div does eighth else end equal equals error every exit fifth first for fourth from front get given global if ignoring in instead into is it its last local me middle mod my ninth not of on onto or out over prop property put ref reference repeat return returning script second set seventh since sixth some start starts tell tenth that the then third through thru timeout times to transaction try until where while whose with without",
    types: "alias boolean class date integer list number real record string text",
    constants: "true false null tab space linefeed quote",
  },
  comments: {
    line: ["--", "#"],
    block: ["(*", "*)"],
    nested: true,
  },
  strings: [{ quote: '"', escape: esc.backslash() }],
  rules: [
    // Two-word built-in constant `missing value`
    rule(
      p
        .seq(p.litFold("missing"), p.span(cs.ws, { min: 1 }), p.litFold("value"), p.wordEnd())
        .emit("const"),
      { prevNot: cs.identCont },
    ),
    // Raw chevron syntax (`«class utf8»`, `«event aevtodoc»`)
    rule(p.seq("«", p.span(cs.ascii.exclude("\n"), { min: 1 }), "»").emit("const")),
    // Pipe-quoted identifiers (`|custom var|`)
    rule(p.seq("|", p.span(cs.not("|\n"), { min: 1 }), "|").emit("var")),
    // Unicode operators
    rule(p.choice("≤", "≥", "≠", "¬").emit("oper")),
  ],
});
