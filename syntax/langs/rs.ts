import {
  codeLang,
  cs,
  lit,
  p,
  type PatInput,
  rule,
  string,
  type SyntaxRule,
  words,
} from "../dsl/index.ts";

const rustStaticLifetime = words({ kwd: "static" });

function rustCharRule(open: string, extraAlts: readonly PatInput[] = []): SyntaxRule {
  return rule(
    p.choice(
      p.seq(p.lit(open).emit("str"), p.look("\\"), p.escape().emit("esc"), p.lit("'").emit("str")),
      p.seq(open, p.notLook(p.char(cs.of("'\n\\"))), p.anyUtf8(), "'").emit("str"),
      ...extraAlts,
    ),
  );
}

export default codeLang({
  name: "rs",
  aliases: ["rust"],
  group: "clike",
  extensions: ["rs"],
  extraRules: [
    rule(p.seq("#", p.opt("!"), "[", p.balanced("[", "]", { quotes: true })).emit("var")),
    ...(["br", "cr", "r"] as const).map((pfx) =>
      rule(
        p
          .delimited({
            open: pfx,
            capture: p.span(cs.of("#"), { min: 1 }),
            openAfter: '"',
            closePre: '"',
          })
          .emit("str"),
      ),
    ),
    ...(["br", "cr", "r"] as const).map((pfx) =>
      string('"', { prefix: pfx, multiline: true, escape: "none" }),
    ),
    ...(["b", "c"] as const).map((pfx) =>
      string('"', { prefix: pfx, multiline: true, escape: "backslash" }),
    ),
    // Rust raw identifier (r#type, r#match) consumed as plain so keywords stay unhighlighted.
    rule(p.seq("r#", p.char(cs.identStart), p.span(cs.identCont))),
    rustCharRule("b'"),
    rustCharRule("'", [
      p.classifySpan(
        (key) => p.seq("'", key(p.seq(p.char(cs.identStart), p.span(cs.identCont)))),
        rustStaticLifetime,
        "type",
      ),
    ]),
    lit("'", "punct"),
    lit("@", "oper"),
  ],
  words: {
    keywords:
      "as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type union unsafe use where while yield",
    types:
      "bool char f32 f64 i8 i16 i32 i64 i128 isize str u8 u16 u32 u64 u128 usize Box Option Result String Vec Cow Arc Rc",
    constants: "true false None Some Ok Err",
    typeAfter: "struct enum trait type impl",
    typeAfterArrow: true,
    bangMacros: true,
    genericCall: "<>",
  },
  comments: { line: "//", block: ["/*", "*/"], nested: true },
  strings: [{ quote: '"', multiline: true, escape: "backslash" }],
});
