import {
  CCBit,
  codeLang,
  type LangSpec,
  lit,
  pat,
  type PatNode,
  patRule,
  quoted,
  type RuleDef,
} from "../tools/compiler/dsl/index.ts";

function rustCharRule(open: string, extraAlts: readonly PatNode[] = []): RuleDef {
  return patRule(
    { firstBytes: open[0]! },
    pat.seq(
      pat.mark(0),
      pat.lit(open),
      pat.mark(1),
      pat.choice(
        pat.seq(
          pat.look(pat.lit("\\")),
          pat.scanEscape(),
          pat.mark(2),
          pat.lit("'"),
          pat.mark(3),
          pat.emit(0, 1, "str"),
          pat.emit(1, 2, "esc"),
          pat.emit(2, 3, "str"),
        ),
        pat.seq(
          pat.notLook(pat.bytes("'\n\\")),
          pat.anyUtf8(),
          pat.lit("'"),
          pat.mark(2),
          pat.emit(0, 2, "str"),
        ),
        ...extraAlts,
      ),
    ),
  );
}

const RUST_EXTRA_RULES: readonly RuleDef[] = [
  patRule(
    { firstBytes: "#" },
    pat.seq(
      pat.mark(0),
      pat.lit("#"),
      pat.opt(pat.lit("!")),
      pat.lit("["),
      pat.balanced("[", "]", 1, 2, { quotes: true }),
      pat.emit(0, 2, "var"),
    ),
  ),
  ...(["br", "cr", "r"] as const).map((pfx) =>
    patRule(
      { firstBytes: pfx[0]! },
      pat.seq(
        pat.mark(0),
        pat.lit(pfx),
        pat.capRun("#", 1),
        pat.lit('"'),
        pat.scanCapEnclosed('"', "", 1, 2),
        pat.emit(0, 2, "str"),
      ),
    ),
  ),
  ...(["br", "cr", "r"] as const).map((pfx) =>
    quoted('"', { prefix: pfx, emit: "str", multiline: true, raw: true }),
  ),
  ...(["b", "c"] as const).map((pfx) =>
    quoted('"', { prefix: pfx, emit: "str", multiline: true, escapes: true }),
  ),
  // Rust raw identifier (r#type, r#match) consumed as plain so keywords stay unhighlighted.
  patRule(
    { firstBytes: "r" },
    pat.seq(
      pat.lit("r#"),
      pat.cls(CCBit.IdentStart),
      pat.span(CCBit.IdentCont),
    ),
  ),
  rustCharRule("b'"),
  rustCharRule("'", [
    pat.seq(
      pat.cls(CCBit.IdentStart),
      pat.span(CCBit.IdentCont),
      pat.mark(2),
      pat.emitTable(0, 2, 1, 2, 1, "type"),
    ),
  ]),
  lit(["'"], "punct"),
];

const rsLang: LangSpec = codeLang({
  name: "rs",
  aliases: ["rust"],
  group: "clike",
  extensions: ["rs"],
  extraTables: [{ groups: [["kwd", "static"]] }],
  extraRules: RUST_EXTRA_RULES,
  keywords:
    "as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type union unsafe use where while yield",
  types:
    "bool char f32 f64 i8 i16 i32 i64 i128 isize str u8 u16 u32 u64 u128 usize Box Option Result String Vec Cow Arc Rc",
  constants: "true false None Some Ok Err",
  typeAfterKeywords: "struct enum trait type impl",
  lineComments: ["//"],
  blockComment: ["/*", "*/"],
  nestedBlockComments: true,
  quotes: '"',
  multilineQuotes: '"',
  stringEscapes: true,
  typeAfterArrow: true,
  bangMacros: true,
});

export default rsLang;
