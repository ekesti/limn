import {
  CCBit,
  commentBlock,
  commentEol,
  cssIdentWord,
  type LangMeta,
  type LangSpec,
  lit,
  pat,
  patRule,
  prefixAlnum,
  prefixCssDot,
  prefixHyphen,
  quoted,
  type RuleDef,
  tr,
} from "../../tools/compiler/dsl/index.ts";

function stylesheetLang(
  meta: LangMeta & { readonly aliases?: readonly string[] },
  isScss: boolean,
): LangSpec {
  const sharedHead: RuleDef[] = [
    commentBlock("/*", "*/", { emitTodo: false }),
    ...(isScss ? [commentEol(["//"], { emitTodo: false })] : []),
    quoted('"', { emit: "str" }),
    quoted("'", { emit: "str" }),
    prefixCssDot("@", { emit: "kwd" }),
    ...(isScss ? [prefixCssDot("$", { emit: "var" })] : []),
  ];
  const cssFuncCall = patRule(
    { firstCC: CCBit.IdentStart | CCBit.Hyphen },
    pat.seq(
      pat.mark(0),
      pat.cls(CCBit.IdentStart | CCBit.Hyphen),
      pat.span(CCBit.IdentCont | CCBit.Hyphen),
      pat.mark(1),
      pat.look(pat.lit("(")),
      pat.emitTable(0, 1, 0, 1, 0, "func"),
    ),
  );
  const sharedTail: RuleDef[] = [
    lit(["(", ")", "[", "]", ",", ";", ":"], "punct"),
    patRule(
      { firstBytes: "0123456789." },
      pat.token(
        pat.seq(
          pat.choice(
            pat.seq(pat.lit("."), pat.cls(CCBit.Digit)),
            pat.cls(CCBit.Digit),
          ),
          pat.span(CCBit.Digit, "."),
          pat.spanBytes("abcdefghijklmnopqrstuvwxyz%"),
        ),
        "num",
      ),
    ),
    lit(["!important"], "kwd"),
    prefixCssDot(".", { emit: "type" }),
  ];
  return {
    ...meta,
    aliases: isScss ? ["sass", "less"] : undefined,
    tables: [{ groups: [["const", "inherit initial unset none auto"]] }],
    modes: [
      {
        name: "root",
        skipSpaces: true,
        rules: [
          ...sharedHead,
          prefixHyphen("#", { emit: "type" }),
          prefixAlnum("#", { emit: "type" }),
          lit(["{"], "punct", tr.push("block")),
          lit(["}"], "punct"),
          ...sharedTail,
          cssFuncCall,
          cssIdentWord({ table: 0 }),
        ],
      },
      {
        name: "block",
        skipSpaces: true,
        rules: [
          ...sharedHead,
          prefixHyphen("#", { emit: "type", hexColor: true }),
          prefixAlnum("#", { emit: "type", hexColor: true }),
          lit(["{"], "punct", tr.push("block")),
          lit(["}"], "punct", tr.pop()),
          ...sharedTail,
          cssFuncCall,
          cssIdentWord({
            table: 0,
            afterPat: { kind: "prop", guardBytes: ":", node: pat.lit(":") },
          }),
        ],
      },
    ],
  };
}

export const CSS_LANGS: readonly LangSpec[] = [
  stylesheetLang({ name: "css", group: "markup", extensions: ["css"] }, false),
  stylesheetLang(
    {
      name: "scss",
      group: "markup",
      extensions: ["scss", "sass", "less"],
    },
    true,
  ),
];
