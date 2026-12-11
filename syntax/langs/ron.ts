import {
  blockComment,
  charLiteral,
  cs,
  defineLang,
  esc,
  identRule,
  lineComment,
  lit,
  number,
  p,
  rule,
  string,
  words,
} from "../dsl/index.ts";

const ronConsts = words({
  const: "Some None true false inf NaN",
});

const ronRawIdent = p.seq("r#", p.char(cs.identStart), p.span(cs.identCont));

export default defineLang(
  {
    name: "ron",
    group: "data",
    extensions: ["ron"],
  },
  (g) => {
    g.mode("root")
      .skipSpaces()
      .rules(
        blockComment("/*", "*/", { nested: true }),
        lineComment("//"),
        rule(p.seq("#![", p.balanced("[", "]", { requireClose: true })).emit("kwd")),
        rule(
          p
            .delimited({
              open: p.choice("br", "r"),
              capture: p.span(cs.of("#")),
              openAfter: '"',
              closePre: '"',
            })
            .emit("str"),
        ),
        string('"', {
          prefix: "b",
          multiline: true,
          escape: esc.backslash("hex2", "uBrace"),
        }),
        string('"', {
          multiline: true,
          escape: esc.backslash("hex2", "uBrace"),
        }),
        charLiteral({ escape: esc.backslash("hex2", "uBrace") }),
        number(),
        rule(p.seq(ronRawIdent.emit("prop"), p.look(p.seq(p.span(cs.ws), ":")))),
        rule(ronRawIdent.emit("var")),
        identRule({
          start: cs.upper,
          cont: cs.identCont,
          table: ronConsts,
          fallback: "var",
        })
          .onFallback(":", "prop")
          .onFallback(p.char(cs.of("(,)]}")), "type")
          .toRule(),
        identRule({
          start: cs.identStart,
          cont: cs.identCont,
          table: ronConsts,
          fallback: "var",
        })
          .onFallback(":", "prop")
          .toRule(),
        lit(["(", ")", "[", "]", "{", "}", ",", ":"], "punct"),
        lit(["+", "-"], "oper"),
      );
  },
);
