import { codeLang, cs, esc, interp, p, regexLiteral, rule, skip, strSpec } from "../dsl/index.ts";

const groovyEsc = esc.backslash("u4", "oct3");

const groovyBraceSkip = skip()
  .quote('"')
  .quote("'")
  .quote("`", { multiline: true, raw: true });

export default codeLang({
  name: "groovy",
  aliases: ["gradle", "jenkinsfile"],
  group: "app",
  filenames: ["jenkinsfile"],
  extensions: ["groovy", "gradle"],
  rules: [
    // Groovy slashy regex pattern (`~/^release-\d+$/`) before `$/.../$` so trailing `$/` doesn't open dollar-slashy.
    regexLiteral("", { prefix: "~" }),
    // Groovy dollar-slashy strings: $/.../$ with $$, $/ escapes and $var / ${...} interpolation.
    rule(
      p.seq(
        p.lit("$/").emit("str"),
        p.repeat(
          p.choice(
            p.span(cs.not("$/"), { min: 1 }).emit("str"),
            p.lit("$$").emit("esc"),
            p.lit("$/").emit("esc"),
            p.seq("${", p.balanced("{", "}", { skip: groovyBraceSkip })).emit("var"),
            p.seq("$", p.char(cs.identStart), p.span(cs.identCont)).emit("var"),
            p.seq(p.notLook("/$"), p.char(cs.of("$/"))).emit("str"),
          ),
        ),
        p.opt(p.lit("/$").emit("str")),
      ),
    ),
  ],
  words: {
    keywords:
      "abstract as assert break case catch class const continue def default do else enum extends final finally for goto if implements import in instanceof interface native new non-sealed package private protected public return static strictfp super switch synchronized this throw throws transient try var volatile while",
    softKeywords: "permits record sealed trait yield",
    softKeywordKeepBefore: "(",
    types:
      "boolean byte char double float int long short void Boolean Byte Character Double Float Integer Long Short String Object List Map Set Closure Range",
    constants: "true false null",
    typeAfter:
      "class interface trait enum record extends implements new instanceof",
    typeParams: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    strSpec('"').withTriple().escape(groovyEsc).interp(interp.dollar()),
    strSpec("'").withTriple().escape(groovyEsc),
  ],
  numberSuffix: p.char(cs.of("iIlLgGfFdD")),
  sigils: { prefixes: "@" },
});
