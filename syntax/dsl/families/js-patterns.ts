import { cs } from "../charset.ts";
import { skipTrivia } from "../constructs.ts";
import { p, type Pattern } from "../pattern.ts";
import { skip } from "../skip.ts";

const JS_IDENT_START = cs.identStart.union("$");
const JS_IDENT_CONT = cs.identCont.union("$");

const jsRegexSkipPat: Pattern = p.seq(
  p.choice("=>", p.char(cs.of("(,=:;!&|?[+-*%~^\n"))),
  p.span(cs.ws),
  "/",
  p.notLook(p.char(cs.of("/*\n"))),
  p.repeat(
    p.choice(
      p.span(cs.not("/[\\\n"), { min: 1 }),
      p.seq("\\", p.char(cs.not("\n"))),
      p.seq(
        "[",
        p.repeat(
          p.choice(
            p.span(cs.not("]\\\n"), { min: 1 }),
            p.seq("\\", p.char(cs.not("\n"))),
          ),
        ),
        "]",
      ),
    ),
  ),
  "/",
);

/** Skips JS/TS quotes, regex literals, and comments inside balanced expressions (JSX, HTML/Svelte/Astro). */
export const jsExprSkip = skip()
  .quote('"')
  .quote("'")
  .quote("`", { multiline: true })
  .lineComment("//")
  .blockComment("/*", "*/")
  .pat(jsRegexSkipPat);

const jsBalancedSkip = skip()
  .quote('"', { multiline: true })
  .quote("'", { multiline: true })
  .quote("`", { multiline: true })
  .lineComment("//")
  .blockComment("/*", "*/")
  .pat("=>");

const tsBraceBlockSkip = p.seq(
  "{",
  p.balanced("{", "}", {
    skip: jsBalancedSkip,
    requireClose: true,
  }),
);

const tsParenSkip = jsBalancedSkip.pat(tsBraceBlockSkip);

export const tsAngleSkipMulti = tsParenSkip;

const jsBlockTrivia = skipTrivia({ block: ["/*", "*/"] });

// Declarative lookahead patterns (FIRST guard masks are inferred automatically).
export const jsPropColonPat: Pattern = p.seq(
  jsBlockTrivia,
  p.choice(p.seq(":", p.notLook(":")), "?:"),
);

const jsOptCallPat: Pattern = p.seq("?.", p.span(cs.ws), "(");

const jsRetTypeAtom: Pattern = p.choice(
  p.seq("(", p.balanced("(", ")", { skip: jsBalancedSkip, requireClose: true })),
  p.seq("[", p.balanced("[", "]", { skip: jsBalancedSkip, requireClose: true })),
  p.seq("{", p.balanced("{", "}", { skip: jsBalancedSkip, requireClose: true })),
  p.seq(
    "<",
    p.balanced("<", ">", {
      skip: tsParenSkip,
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

export const jsParenArrowPat: Pattern = p.seq(
  "(",
  p.balanced("(", ")", {
    skip: tsParenSkip,
    requireClose: true,
    stop: cs.of(";"),
  }),
  p.span(cs.ws),
  jsArrowTail,
);

const jsGenericAngleHead: Pattern = p.seq(
  "<",
  p.balanced("<", ">", {
    skip: tsParenSkip,
    requireClose: true,
    stop: cs.of("\n;{"),
  }),
  p.span(cs.ws),
);

export const jsGenericArrowPat: Pattern = p.seq(
  jsGenericAngleHead,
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

const jsAsyncPrefix: Pattern = p.seq(
  "async",
  p.notLook(p.char(JS_IDENT_CONT)),
  p.span(cs.ws, { min: 1 }),
  p.look(p.char(JS_IDENT_START.union("(<"))),
);

export const jsFuncRhsPat: Pattern = p.limit(
  256,
  p.seq(
    "=",
    p.span(cs.ws),
    p.look(p.char(JS_IDENT_START.union("(<"))),
    p.opt(jsAsyncPrefix),
    p.choice(
      p.seq(p.opt(jsGenericAngleHead), jsParenArrowPat),
      jsFuncKwPat,
      jsIdentArrowPat,
    ),
  ),
);

export const jsAfterIdentPat: Pattern = p.choice(jsOptCallPat, jsFuncRhsPat);

const tsAngleParenPat: Pattern = p.limit(
  128,
  p.seq(
    "<",
    p.notLook(p.char(cs.allWs.union("="))),
    p.balanced("<", ">", {
      skip: tsParenSkip,
      requireClose: true,
      stop: cs.of("\n;{}"),
    }),
    p.span(cs.ws),
    "(",
  ),
);

const tsGenericCallPat: Pattern = p.seq(p.opt("?."), tsAngleParenPat);

export const tsMethodHeadPat: Pattern = p.seq(
  p.span(cs.ws),
  p.opt("?"),
  p.span(cs.ws),
  p.choice("(", tsAngleParenPat),
);

export const tsAfterIdentPat: Pattern = p.choice(
  jsOptCallPat,
  tsGenericCallPat,
  jsFuncRhsPat,
);
