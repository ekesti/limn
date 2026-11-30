import {
  CCBit,
  commentBlock,
  commentEol,
  type LangMeta,
  type LangSpec,
  lit,
  patRule,
  quoted,
  type RuleDef,
  tr,
  word,
} from "../../../tools/compiler/ir.ts";
import { HEX_BYTES, HYPHEN_IDENT_CONT, pat } from "../pat.ts";
import { prefixed, type PrefixedOpts } from "../rules.ts";

const CSS_START_CC = CCBit.IdentStart | CCBit.Hyphen;

const cssIdentWord = (extra?: Parameters<typeof word>[2]): RuleDef =>
  word(CSS_START_CC, HYPHEN_IDENT_CONT, extra);

const prefixCss = (ch: string, opts?: PrefixedOpts): RuleDef =>
  prefixed(ch, CSS_START_CC, HYPHEN_IDENT_CONT, opts);

function cssHashRule(allowHexColor: boolean): RuleDef {
  const identMatch = pat.seq(
    pat.cls(CCBit.IdentCont | CCBit.Hyphen),
    pat.span(HYPHEN_IDENT_CONT),
    pat.mark("end"),
    pat.emit("start", "end", "type"),
  );
  if (!allowHexColor) {
    return patRule(
      { firstBytes: "#" },
      pat.seq(pat.mark("start"), pat.lit("#"), identMatch),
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
    pat.mark("end"),
    pat.emit("start", "end", "num"),
  );
  return patRule(
    { firstBytes: "#" },
    pat.seq(pat.mark("start"), pat.lit("#"), pat.choice(hexMatch, identMatch)),
  );
}

export function stylesheetLang(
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
      pat.mark("start"),
      pat.lit("--"),
      pat.span(CCBit.IdentCont | CCBit.Hyphen, undefined, 1),
      pat.mark("end"),
      pat.choice(
        pat.seq(pat.look(pat.lit(":")), pat.emit("start", "end", "prop")),
        pat.emit("start", "end", "var"),
      ),
    ),
  );
  const cssFuncCall = patRule(
    { firstCC: CCBit.IdentStart | CCBit.Hyphen },
    pat.seq(
      pat.mark("start"),
      pat.cls(CCBit.IdentStart | CCBit.Hyphen),
      pat.span(CCBit.IdentCont | CCBit.Hyphen),
      pat.mark("end"),
      pat.look(pat.lit("(")),
      pat.emitTable("start", "end", "start", "end", 0, "func"),
    ),
  );
  const sharedTail: RuleDef[] = [
    lit(["(", ")", "[", "]", ",", ";", ":"], "punct"),
    lit(
      ["~=", "|=", "^=", "$=", "*=", ">", "+", "~", "=", "*", "&", "|", "/"],
      "oper",
    ),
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
