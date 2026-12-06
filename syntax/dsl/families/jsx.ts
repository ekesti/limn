import { esc } from "../escape.ts";
import type { GrammarBuilder } from "../builder.ts";
import { cs } from "../charset.ts";
import { delimEmbed } from "../helpers.ts";
import { jsExprSkip, jsParenArrowPat, tsAngleSkipMulti } from "./js-patterns.ts";
import { p } from "../pattern.ts";
import {
  blockComment,
  ident,
  lineComment,
  lit,
  type ModeRef,
  rule,
  string,
  type SyntaxRule,
  type Trans,
} from "../rules.ts";

export const JSX_TAG_START = cs.alpha.union("_$");
const JSX_TAG_LOWER = cs.lower.union("_$", cs.nonAscii);
const JSX_TAG_CONT = cs.identCont.union(".-");
const JSX_ATTR_SET = cs.identCont.union("-:");

function jsxBraceEmbed(exprMode: ModeRef, tr?: Trans): SyntaxRule {
  return delimEmbed({
    open: "{",
    close: "}",
    body: { embedMode: exprMode },
    skip: jsExprSkip,
    trans: tr,
  });
}

export interface JsxModes {
  readonly jsxBody: ModeRef;
  readonly jsxOpenTag: ModeRef;
  readonly jsxCloseTag: ModeRef;
}

export function addJsxModes(
  g: GrammarBuilder,
  exprMode: ModeRef,
  typed = false,
  typeName?: ModeRef,
  typeAngle?: ModeRef,
): JsxModes {
  const jsxCloseTag = g.mode("jsxCloseTag");
  const jsxCloseEnd = g.mode("jsxCloseEnd");
  const jsxOpenTag = g.mode("jsxOpenTag");
  const jsxAttrs = g.mode("jsxAttrs");
  const jsxBody = g.mode("jsxBody");
  const jsxAttrEq = g.mode("jsxAttrEq");
  const jsxAttrVal = g.mode("jsxAttrVal");

  jsxCloseTag.onDefault(g.popReconsume()).rules(
    ident({
      start: cs.upper,
      cont: JSX_TAG_CONT,
      fallback: "type",
      trans: g.to(jsxCloseEnd),
    }),
    ident({
      start: JSX_TAG_LOWER,
      cont: JSX_TAG_CONT,
      fallback: "kwd",
      trans: g.to(jsxCloseEnd),
    }),
  );

  jsxCloseEnd
    .skipSpaces()
    .onDefault(g.popReconsume())
    .rules(lit(">", "punct", { trans: g.pop() }));

  jsxOpenTag.onDefault(g.popReconsume()).rules(
    ident({
      start: cs.upper,
      cont: JSX_TAG_CONT,
      fallback: "type",
      trans: g.to(jsxAttrs),
    }),
    ident({
      start: JSX_TAG_LOWER,
      cont: JSX_TAG_CONT,
      fallback: "kwd",
      trans: g.to(jsxAttrs),
    }),
  );

  jsxAttrs.skipSpaces().rules(
    lineComment("//"),
    blockComment("/*", "*/"),
    lit("/>", "punct", { trans: g.pop() }),
    ...(typed
      ? [
          // Rescue TSX generic function types (`<T>(x: T) => T`) from entering jsxBody.
          rule(
            p.seq(
              p.lit(">").emit("oper"),
              p.look(p.limit(256, p.seq(p.span(cs.ws), jsParenArrowPat))),
            ),
            { trans: g.pop() },
          ),
        ]
      : []),
    lit(">", "punct", { trans: g.to(jsxBody) }),
    ...(typed
      ? [
          // Rescue TSX generic arrow functions (<T,>, <T = X>, <T extends Foo>) from jsxAttrs.
          lit(",", "punct", { trans: g.pop() }),
          lit("=", "oper", { trans: g.pop() }),
          ...(typeName
            ? [lit("extends", "kwd", { requireSpaceAfter: true, trans: g.to(typeName) })]
            : []),
          delimEmbed({
            open: "<",
            close: ">",
            body: { embedMode: typeAngle ?? exprMode },
            skip: tsAngleSkipMulti,
          }),
        ]
      : []),
    jsxBraceEmbed(exprMode),
    ident({
      start: JSX_ATTR_SET,
      cont: JSX_ATTR_SET,
      fallback: "prop",
      trans: g.to(jsxAttrEq),
    }),
  );

  jsxBody.rules(
    lit("<>", "punct", { trans: g.push(jsxBody) }),
    lit("</>", "punct", { trans: g.pop() }),
    lit("</", "punct", { nextIn: JSX_TAG_START, trans: g.to(jsxCloseTag) }),
    lit("<", "punct", { nextIn: JSX_TAG_START, trans: g.push(jsxOpenTag) }),
    jsxBraceEmbed(exprMode),
  );

  jsxAttrEq
    .skipSpaces()
    .onDefault(g.toReconsume(jsxAttrs))
    .rules(lit("=", "oper", { trans: g.to(jsxAttrVal) }));

  jsxAttrVal
    .skipSpaces()
    .onDefault(g.toReconsume(jsxAttrs))
    .rules(
      string('"', { escape: esc.none, multiline: true, trans: g.to(jsxAttrs) }),
      string("'", { escape: esc.none, multiline: true, trans: g.to(jsxAttrs) }),
      jsxBraceEmbed(exprMode, g.to(jsxAttrs)),
    );

  return { jsxBody, jsxOpenTag, jsxCloseTag };
}
