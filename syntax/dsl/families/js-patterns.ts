import { cs } from "../charset.ts";
import {
  blockCommentSkip,
  lineCommentSkip,
  p,
  type Pattern,
  quotedSkip,
} from "../pattern.ts";

const JS_IDENT_START = cs.identStart.union("$");
const JS_IDENT_CONT = cs.identCont.union("$");

const jsBalancedSkip: Pattern = p.choice(
  quotedSkip('"', true),
  quotedSkip("'", true),
  quotedSkip("`", true),
  lineCommentSkip("//"),
  blockCommentSkip("/*", "*/"),
  "=>",
);

const tsAngleSkip: Pattern = p.choice(
  jsBalancedSkip,
  p.seq(
    "{",
    p.balanced("{", "}", {
      skip: jsBalancedSkip,
      requireClose: true,
      stop: cs.of("\n"),
    }),
  ),
);

// Declarative lookahead patterns (FIRST guard masks are inferred automatically).
export const jsPropColonPat: Pattern = p.choice(
  p.seq(":", p.notLook(":")),
  "?:",
);

export const jsOptCallPat: Pattern = p.seq("?.", p.span(cs.ws), "(");

export const jsCallParenPat: Pattern = p.choice("(", jsOptCallPat);

const jsRetTypeAtom: Pattern = p.choice(
  p.seq("(", p.balanced("(", ")", { skip: jsBalancedSkip, requireClose: true })),
  p.seq("[", p.balanced("[", "]", { skip: jsBalancedSkip, requireClose: true })),
  p.seq("{", p.balanced("{", "}", { skip: jsBalancedSkip, requireClose: true })),
  p.seq(
    "<",
    p.balanced("<", ">", {
      skip: tsAngleSkip,
      requireClose: true,
      stop: cs.of("\n;{"),
    }),
  ),
  p.seq(p.notLook("=>"), p.char(cs.not("\n;,)"))),
);

const jsArrowTail: Pattern = p.choice(
  "=>",
  p.seq(":", p.repeat(jsRetTypeAtom), "=>"),
);

const jsParenArrowPat: Pattern = p.seq(
  "(",
  p.balanced("(", ")", {
    skip: jsBalancedSkip,
    requireClose: true,
    stop: cs.of(";"),
  }),
  p.span(cs.ws),
  jsArrowTail,
);

const jsGenericArrowPat: Pattern = p.seq(
  "<",
  p.balanced("<", ">", {
    skip: tsAngleSkip,
    requireClose: true,
    stop: cs.of("\n;{"),
  }),
  p.span(cs.ws),
  jsParenArrowPat,
);

const jsFuncKwPat: Pattern = p.seq(
  "function",
  p.notLook(p.char(JS_IDENT_CONT)),
);

const jsIdentArrowPat: Pattern = p.seq(
  p.char(JS_IDENT_START),
  p.span(JS_IDENT_CONT),
  p.span(cs.ws),
  "=>",
);

const jsIdentRhsPat: Pattern = p.choice(
  jsFuncKwPat,
  p.seq(
    "async",
    p.notLook(p.char(JS_IDENT_CONT)),
    p.span(cs.ws, { min: 1 }),
    p.choice(jsParenArrowPat, jsGenericArrowPat, jsFuncKwPat, jsIdentArrowPat),
  ),
  jsIdentArrowPat,
);

const jsFuncRhsPat: Pattern = p.limit(
  256,
  p.seq(
    "=",
    p.span(cs.ws),
    p.look(p.char(JS_IDENT_START.union("(<"))),
    p.choice(jsParenArrowPat, jsGenericArrowPat, jsIdentRhsPat),
  ),
);

export const jsAfterIdentPat: Pattern = p.choice(jsOptCallPat, jsFuncRhsPat);

const tsGenericCallPat: Pattern = p.limit(
  128,
  p.seq(
    p.opt("?."),
    "<",
    p.notLook(p.char(cs.of(" \t\r\n="))),
    p.balanced("<", ">", {
      skip: tsAngleSkip,
      requireClose: true,
      stop: cs.of("\n;{}"),
    }),
    p.span(cs.ws),
    "(",
  ),
);

export const tsCallPat: Pattern = p.choice(jsCallParenPat, tsGenericCallPat);

export const tsAfterIdentPat: Pattern = p.choice(
  jsOptCallPat,
  tsGenericCallPat,
  jsFuncRhsPat,
);
