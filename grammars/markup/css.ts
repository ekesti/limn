import {
  CCBit,
  commentBlock,
  commentEol,
  HEX_BYTES,
  HYPHEN_IDENT_CONT,
  type LangMeta,
  type LangSpec,
  lit,
  pat,
  patRule,
  prefixed,
  type PrefixedOpts,
  quoted,
  type RuleDef,
  tr,
  word,
} from "../../tools/compiler/dsl/index.ts";

const CSS_START_CC = CCBit.IdentStart | CCBit.Hyphen;

const cssIdentWord = (extra?: Parameters<typeof word>[2]): RuleDef =>
  word(CSS_START_CC, HYPHEN_IDENT_CONT, extra);

const prefixCss = (ch: string, opts?: PrefixedOpts): RuleDef =>
  prefixed(ch, CSS_START_CC, HYPHEN_IDENT_CONT, opts);

function cssHashRule(allowHexColor: boolean): RuleDef {
  const identMatch = pat.seq(
    pat.cls(CCBit.IdentCont | CCBit.Hyphen),
    pat.span(HYPHEN_IDENT_CONT),
    pat.mark(1),
    pat.emit(0, 1, "type"),
  );
  if (!allowHexColor) {
    return patRule(
      { firstBytes: "#" },
      pat.seq(pat.mark(0), pat.lit("#"), identMatch),
    );
  }
  const hexMatch = pat.seq(
    pat.choice(
      pat.spanBytes(HEX_BYTES, 8, 8),
      pat.spanBytes(HEX_BYTES, 6, 6),
      pat.spanBytes(HEX_BYTES, 4, 4),
      pat.spanBytes(HEX_BYTES, 3, 3),
    ),
    pat.notLook(pat.cls(HYPHEN_IDENT_CONT)),
    pat.mark(1),
    pat.emit(0, 1, "num"),
  );
  return patRule(
    { firstBytes: "#" },
    pat.seq(pat.mark(0), pat.lit("#"), pat.choice(hexMatch, identMatch)),
  );
}

function stylesheetLang(
  meta: LangMeta & { readonly aliases?: readonly string[] },
  isScss: boolean,
): LangSpec {
  const sharedHead: RuleDef[] = [
    commentBlock("/*", "*/", { emitTodo: false }),
    ...(isScss ? [commentEol(["//"], { emitTodo: false })] : []),
    quoted('"', { emit: "str", escapes: true }),
    quoted("'", { emit: "str", escapes: true }),
    prefixCss("@", { emit: "kwd" }),
    ...(isScss ? [prefixCss("$", { emit: "var" })] : []),
  ];
  const cssPseudoElem = prefixCss(":", { prefix: "::", emit: "kwd" });
  const cssPseudoClassRoot = prefixCss(":", { emit: "kwd" });
  const cssPseudoClassBlock = prefixCss(":", {
    emit: "kwd",
    prevNot: CCBit.IdentCont,
  });
  const cssCustomProp = patRule(
    { firstBytes: "-" },
    pat.seq(
      pat.mark(0),
      pat.lit("--"),
      pat.span(CCBit.IdentCont | CCBit.Hyphen, undefined, 1),
      pat.mark(1),
      pat.choice(
        pat.seq(pat.look(pat.lit(":")), pat.emit(0, 1, "prop")),
        pat.emit(0, 1, "var"),
      ),
    ),
  );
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
    lit(["~=", "|=", "^=", "$=", "*=", ">", "+", "~", "=", "*", "&", "|", "/"], "oper"),
    lit(["-"], "oper", undefined, { requireSpaceAfter: true }),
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
    prefixCss(".", { emit: "type" }),
    cssCustomProp,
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
          cssHashRule(false),
          lit(["{"], "punct", tr.push("block")),
          lit(["}"], "punct"),
          cssPseudoElem,
          cssPseudoClassRoot,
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
          cssHashRule(true),
          lit(["{"], "punct", tr.push("block")),
          lit(["}"], "punct", tr.pop()),
          cssPseudoElem,
          cssPseudoClassBlock,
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
