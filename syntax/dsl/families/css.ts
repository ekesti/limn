import { defineLang, type GrammarBuilder } from "../builder.ts";
import { cs } from "../charset.ts";
import { sigil, type SigilOpts } from "../helpers.ts";
import { p } from "../pattern.ts";
import {
  blockComment,
  ident,
  lit,
  rule,
  type SyntaxLang,
  type SyntaxLangMeta,
  type SyntaxRule,
  type WordCheckInput,
} from "../rules.ts";
import { words } from "../words.ts";

const CSS_START = cs.identStart.union("-");
const CSS_CONT = cs.hyphenIdent;

const CSS_CONSTS = words({ const: "inherit initial unset none auto" });

const cssIdent = (opts?: Parameters<typeof ident>[0]): SyntaxRule =>
  ident({ start: CSS_START, cont: CSS_CONT, ...opts });

export const cssPrefixed = (prefix: string, opts?: SigilOpts): SyntaxRule =>
  sigil(prefix, { start: CSS_START, cont: CSS_CONT, ...opts });

export const cssStrEsc: SyntaxRule = rule(
  p
    .seq(
      "\\",
      p.choice(
        p.seq(
          p.span(cs.hex, { min: 1, max: 6 }),
          p.opt(p.choice("\r\n", p.char(cs.of(" \t\r\n\f")))),
        ),
        "\r\n",
        p.char(cs.any),
      ),
    )
    .emit("esc"),
);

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

export interface StylesheetLangOpts extends SyntaxLangMeta {
  readonly rootHexColors?: boolean;
  readonly extraComments?: readonly SyntaxRule[];
  readonly extraHead?: readonly SyntaxRule[];
  readonly strings?: (
    g: GrammarBuilder,
    exprRules: (stringRules: readonly SyntaxRule[]) => readonly SyntaxRule[],
  ) => readonly SyntaxRule[];
}

export function stylesheetLang(opts: StylesheetLangOpts): SyntaxLang {
  const { rootHexColors = false, extraComments = [], extraHead = [], strings, ...meta } = opts;
  return defineLang(meta, (g) => {
    const root = g.mode("root");
    const block = g.mode("block");

    const customPropName = p.seq("--", p.span(CSS_CONT, { min: 1 }));
    const cssCustomProp = rule(
      p.choice(
        p.seq(customPropName.emit("prop"), p.look(":")),
        customPropName.emit("var"),
      ),
    );

    const cssEscChar = p.seq("\\", p.char(cs.not("\n")));

    const cssUnquotedUrl = rule(
      p.seq(
        p.litFold("url").emit("func"),
        p.lit("(").emit("punct"),
        p.span(cs.ws),
        p.notLook(p.char(cs.of("\"'"))),
        p.choice(
          p.balanced("(", ")", {
            skip: cssEscChar,
            stop: cs.of("\n\r"),
            body: { emit: "str", trimRight: true },
            closeKind: "punct",
          }),
          p.span(cs.not(")\n\r"), { min: 1 }).emit("str", { trimRight: true }),
        ),
      ),
      { prevNot: cs.hyphenIdent },
    );

    const cssFuncCheck: WordCheckInput = {
      when: "onFallback",
      match: "(",
      emit: "func",
      noSpace: true,
    };

    const cssClassIdent = rule(
      p.seq(
        p
          .seq(
            ".",
            p.choice(p.char(CSS_START), cssEscChar),
            p.repeat(p.choice(p.span(CSS_CONT, { min: 1 }), cssEscChar)),
          )
          .emit("type"),
        p.notLook("("),
      ),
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
      lit(".", "punct"),
      cssCustomProp,
    ];

    const buildHead = (stringRules: readonly SyntaxRule[]): SyntaxRule[] => [
      blockComment("/*", "*/"),
      ...extraComments,
      ...stringRules,
      cssPrefixed("@", { emit: "kwd" }),
      ...extraHead,
    ];

    const stringRules = strings
      ? strings(g, (strRules) => [
          ...buildHead(strRules),
          cssHashRule(true),
          ...sharedTail,
          cssUnquotedUrl,
          cssIdent({ table: CSS_CONSTS, checks: [cssFuncCheck] }),
        ])
      : (() => {
          const cssDblStr = g.interpString("cssDblStr", {
            close: '"',
            extraRules: [cssStrEsc],
          });
          const cssSglStr = g.interpString("cssSglStr", {
            close: "'",
            extraRules: [cssStrEsc],
          });
          return [
            lit('"', "str", { trans: g.push(cssDblStr) }),
            lit("'", "str", { trans: g.push(cssSglStr) }),
          ];
        })();

    const sharedHead = buildHead(stringRules);

    root.skipSpaces().rules(
      ...sharedHead,
      cssHashRule(rootHexColors),
      lit("{", "punct", { trans: g.push(block) }),
      lit("}", "punct"),
      cssPrefixed("::", { emit: "kwd" }),
      cssPrefixed(":", { emit: "kwd" }),
      ...sharedTail,
      cssUnquotedUrl,
      cssIdent({
        table: CSS_CONSTS,
        checks: [
          cssFuncCheck,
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
      cssPrefixed("::", { emit: "kwd" }),
      cssPrefixed(":", { emit: "kwd", prevNot: cs.identCont }),
      rule(
        p.seq(
          p.seq(":", p.char(CSS_START), p.span(CSS_CONT)).emit("kwd"),
          p.look(cssBlockSelectorLook),
        ),
      ),
      ...sharedTail,
      cssUnquotedUrl,
      cssIdent({
        table: CSS_CONSTS,
        checks: [
          cssFuncCheck,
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
  });
}
