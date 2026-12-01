import { cs } from "../charset.ts";
import {
  blockComment,
  defineLang,
  ident,
  lineComment,
  lit,
  rule,
  sigil,
  type SigilOpts,
  string,
  type SyntaxLang,
  type SyntaxLangMeta,
  type SyntaxRule,
} from "../lang.ts";
import { p } from "../pattern.ts";
import { words } from "../words.ts";

const CSS_START = cs.identStart.union("-");
const CSS_CONT = cs.hyphenIdent;

const CSS_CONSTS = words({ const: "inherit initial unset none auto" });

const cssIdent = (opts?: Parameters<typeof ident>[0]): SyntaxRule =>
  ident({ start: CSS_START, cont: CSS_CONT, ...opts });

const prefixCss = (prefix: string, opts?: SigilOpts): SyntaxRule =>
  sigil(prefix, { start: CSS_START, cont: CSS_CONT, ...opts });

function cssHashRule(allowHexColor: boolean): SyntaxRule {
  const identBody = p.seq(p.char(CSS_CONT), p.span(CSS_CONT));
  if (!allowHexColor) {
    return rule(p.seq("#", identBody).emit("type"));
  }
  const hexBody = p.seq(
    p.choice(
      p.span(cs.hex, { min: 8, max: 8 }),
      p.span(cs.hex, { min: 6, max: 6 }),
      p.span(cs.hex, { min: 4, max: 4 }),
      p.span(cs.hex, { min: 3, max: 3 }),
    ),
    p.notLook(p.char(CSS_CONT)),
  );
  return rule(
    p.choice(
      p.seq("#", hexBody).emit("num"),
      p.seq("#", identBody).emit("type"),
    ),
  );
}

export function stylesheetLang(
  meta: SyntaxLangMeta,
  isScss: boolean,
): SyntaxLang {
  return defineLang(
    {
      ...meta,
      aliases: isScss ? ["sass", "less"] : meta.aliases,
    },
    (g) => {
      const root = g.mode("root");
      const block = g.mode("block");
      const scssInterp = isScss ? g.mode("scssInterp") : undefined;
      const scssDblStr = isScss
        ? g.interpString("scssDblStr", {
            close: '"',
            exprOpener: "#{",
            exprMode: scssInterp,
            backslashEscapes: true,
          })
        : undefined;
      const scssSglStr = isScss
        ? g.interpString("scssSglStr", {
            close: "'",
            exprOpener: "#{",
            exprMode: scssInterp,
            backslashEscapes: true,
          })
        : undefined;

      const sharedHead: SyntaxRule[] = [
        blockComment("/*", "*/", { words: false }),
        ...(isScss ? [lineComment("//", { words: false })] : []),
        ...(isScss && scssDblStr && scssSglStr
          ? [
              lit('"', "str", { trans: g.push(scssDblStr) }),
              lit("'", "str", { trans: g.push(scssSglStr) }),
            ]
          : [
              string('"', { escape: "backslash" }),
              string("'", { escape: "backslash" }),
            ]),
        prefixCss("@", { emit: "kwd" }),
        ...(isScss ? [prefixCss("$", { emit: "var" })] : []),
      ];

      const customPropName = p.seq("--", p.span(CSS_CONT, { min: 1 }));
      const cssCustomProp = rule(
        p.choice(
          p.seq(customPropName.emit("prop"), p.look(":")),
          customPropName.emit("var"),
        ),
      );

      const cssUnquotedUrl = rule(
        p.seq(
          p.litFold("url").emit("func"),
          p.lit("(").emit("punct"),
          p.span(cs.ws),
          p.notLook(p.char(cs.of("\"'"))),
          p.span(cs.not(")\n\r"), { min: 1 }).emit("str", { trimRight: true }),
          p.opt(p.lit(")").emit("punct")),
        ),
        { prevNot: cs.hyphenIdent },
      );

      const cssFuncCall = rule(
        p.seq(
          p.seq(p.char(CSS_START), p.span(CSS_CONT)).classify(CSS_CONSTS, "func"),
          p.look("("),
        ),
      );

      const cssEscChar = p.seq("\\", p.char(cs.not("\n")));
      const cssClassIdent = rule(
        p
          .seq(
            ".",
            p.choice(p.char(CSS_START), cssEscChar),
            p.repeat(p.choice(p.span(CSS_CONT, { min: 1 }), cssEscChar)),
          )
          .emit("type"),
      );

      const sharedTail: SyntaxRule[] = [
        lit(["(", ")", "[", "]", ",", ";", ":"], "punct"),
        lit(
          ["~=", "|=", "^=", "$=", "*=", ">", "+", "~", "=", "*", "&", "|", "/"],
          "oper",
        ),
        lit("-", "oper", { requireSpaceAfter: true }),
        rule(
          p
            .seq(
              p.opt("-"),
              p.choice(p.seq(".", p.char(cs.digit)), p.char(cs.digit)),
              p.span(cs.digit.union(".")),
              p.span(cs.alpha.union("%")),
            )
            .emit("num"),
          { prevNot: cs.identCont },
        ),
        lit("!important", "kwd"),
        cssClassIdent,
        cssCustomProp,
      ];

      root.skipSpaces().rules(
        ...sharedHead,
        cssHashRule(isScss),
        lit("{", "punct", { trans: g.push(block) }),
        lit("}", "punct"),
        prefixCss("::", { emit: "kwd" }),
        prefixCss(":", { emit: "kwd" }),
        ...sharedTail,
        cssUnquotedUrl,
        cssFuncCall,
        cssIdent({
          table: CSS_CONSTS,
          checks: [
            { when: "onFallback", match: p.seq(":", p.char(cs.ws)), emit: "prop" },
          ],
        }),
      );

      const cssBlockSelectorLook = p.seq(p.span(cs.not(";{}\n")), "{");

      block.skipSpaces().rules(
        ...sharedHead,
        cssHashRule(true),
        lit("{", "punct", { trans: g.push(block) }),
        lit("}", "punct", { trans: g.pop() }),
        prefixCss("::", { emit: "kwd" }),
        prefixCss(":", { emit: "kwd", prevNot: cs.identCont }),
        rule(
          p.seq(
            p.seq(":", p.char(CSS_START), p.span(CSS_CONT)).emit("kwd"),
            p.look(cssBlockSelectorLook),
          ),
        ),
        ...sharedTail,
        cssUnquotedUrl,
        cssFuncCall,
        cssIdent({
          table: CSS_CONSTS,
          checks: [
            {
              when: "onFallback",
              match: p.seq(
                ":",
                p.notLook(":"),
                p.choice(p.char(cs.ws), p.notLook(cssBlockSelectorLook)),
              ),
              emit: "prop",
            },
          ],
        }),
      );

      if (scssInterp) {
        scssInterp.skipSpaces().rules(
          lit("}", "kwd", { trans: g.pop() }),
          ...sharedHead,
          cssHashRule(true),
          ...sharedTail,
          cssUnquotedUrl,
          cssFuncCall,
          cssIdent({ table: CSS_CONSTS }),
        );
      }
    },
  );
}
