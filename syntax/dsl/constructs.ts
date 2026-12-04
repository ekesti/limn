import type { GrammarBuilder, ModeBuilder } from "./builder.ts";
import { type CharSet, cs } from "./charset.ts";
import { blockCommentSkip, lineCommentSkip, p, type Pattern } from "./pattern.ts";
import { ident, lit, type ModeRef, rule, type SyntaxRule } from "./rules.ts";

/** Context provided by language templates (such as `codeLang`) to composable constructs. */
export interface CodeContext {
  readonly root: ModeRef;
  readonly afterDot?: ModeRef;
  readonly interpExpr?: ModeRef;
  readonly start: CharSet;
  readonly cont: CharSet;
  readonly inheritRoot: (
    mode: ModeBuilder,
    opts?: {
      readonly prefix?: readonly SyntaxRule[];
      readonly beforePunct?: readonly SyntaxRule[];
    },
  ) => void;
}

export interface CPreprocOpts {
  /** Directives whose remaining text on the line is free message text (default: `["error", "warning"]`). */
  readonly textDirectives?: readonly string[];
  /** `#pragma <name>` subdirectives whose remaining text on the line is free text (default: `["mark"]`). */
  readonly textPragmas?: readonly string[];
  /** Whether trailing `\` continues preprocessor directives onto the next line (default: `true`). */
  readonly lineContinuation?: boolean;
}

/** C/C++/C#/GLSL preprocessor directives (`#include <...>`, `#error` free text, `#define` lines). */
export function cPreproc(
  g: GrammarBuilder,
  ctx: CodeContext,
  opts?: CPreprocOpts,
): readonly SyntaxRule[] {
  const textDirectives = opts?.textDirectives ?? ["error", "warning"];
  const textPragmas = opts?.textPragmas ?? ["mark"];
  const lineContinuation = opts?.lineContinuation ?? true;

  const ppLine = g.mode("ppLine").skipSpaces().onNewline(g.to(ctx.root));
  const ppInclude = g
    .mode("ppInclude")
    .skipSpaces()
    .onNewline(g.to(ctx.root))
    .onDefault(g.popReconsume());
  ppInclude.rules(
    rule(p.seq("<", p.span(cs.not(">\n")), ">").emit("str"), {
      trans: g.to(ppLine),
    }),
  );
  ctx.inheritRoot(ppLine, lineContinuation ? { prefix: [lit(["\\\r\n", "\\\n"], "plain")] } : undefined);

  const extraRules: SyntaxRule[] = [];
  if (textDirectives.length > 0 || textPragmas.length > 0) {
    const ppText = g.mode("ppText").defaultKind("plain").onNewline(g.to(ctx.root));
    if (lineContinuation) {
      ppText.rules(lit(["\\\r\n", "\\\n"], "plain"));
    }
    if (textPragmas.length > 0) {
      extraRules.push(
        rule(
          p.seq(
            p.seq("#", p.span(cs.ws), "pragma").emit("kwd"),
            p.span(cs.ws, { min: 1 }),
            p.choice(...textPragmas),
            p.notLook(p.char(cs.identCont)),
          ),
          { atLineStart: true, trans: g.to(ppText) },
        ),
      );
    }
    if (textDirectives.length > 0) {
      extraRules.push(
        rule(
          p
            .seq("#", p.span(cs.ws), p.choice(...textDirectives), p.notLook(p.char(cs.identCont)))
            .emit("kwd"),
          { atLineStart: true, trans: g.to(ppText) },
        ),
      );
    }
  }

  return [
    rule(
      p.seq("#", p.span(cs.ws), "include", p.notLook(p.char(cs.identCont))).emit("kwd"),
      { atLineStart: true, trans: g.push(ppInclude, { returnTo: ppLine }) },
    ),
    ...extraRules,
    rule(
      p.seq("#", p.span(cs.ws), p.char(cs.identStart), p.span(cs.identCont)).emit("kwd"),
      { atLineStart: true, trans: g.to(ppLine) },
    ),
    lit("#", "kwd", { atLineStart: true, trans: g.to(ppLine) }),
  ];
}

/** Rust/PHP/Lean-style bracketed attributes (`#[attr(...)]`, `#![...]`, `@[...]`). */
export function bracketAttr(
  g: GrammarBuilder,
  ctx: CodeContext,
  openers: readonly string[],
): SyntaxRule {
  const attrHead = g.mode("attrHead");
  const attrPair = g.delimPair({
    name: "attrBody",
    nestedName: "attrNested",
    open: "[",
    close: "]",
  });
  attrHead
    .skipSpaces()
    .onDefault(g.toReconsume(attrPair.outer))
    .rules(
      lit("]", "punct", { trans: g.pop() }),
      lit(["::", "\\"], "punct"),
      rule(
        p
          .seq(p.char(ctx.start), p.span(ctx.cont), p.look(p.choice("::", "\\")))
          .emit("var"),
      ),
      ident({
        start: ctx.start,
        cont: ctx.cont,
        fallback: "var",
        trans: g.to(attrPair.outer),
      }),
    );
  ctx.inheritRoot(attrPair.outer, { beforePunct: attrPair.outerPrefix });
  ctx.inheritRoot(attrPair.nested, { beforePunct: attrPair.nestedPrefix });
  return lit(openers, "punct", { trans: g.push(attrHead) });
}

/** Block comment whose open and close delimiters only match when alone on a line (e.g. MATLAB `%{` / `%}`). */
export function lineBlockComment(
  g: GrammarBuilder,
  open: string,
  close: string,
  opts?: { readonly name?: string; readonly nested?: boolean },
): SyntaxRule {
  const hws = cs.of(" \t\r");
  const mode = g.mode(opts?.name ?? "blockCmnt").defaultKind("cmnt");
  mode.rules(
    rule(p.seq("\n", p.span(hws), close, p.span(hws), p.atEol()).emit("cmnt"), {
      trans: g.pop(),
    }),
    ...(opts?.nested
      ? [
          rule(p.seq("\n", p.span(hws), open, p.span(hws), p.atEol()).emit("cmnt"), {
            trans: g.push(mode),
          }),
        ]
      : []),
    lit("\n", "cmnt"),
  );
  return rule(p.seq(open, p.span(hws), p.atEol()).emit("cmnt"), {
    atLineStart: true,
    trans: g.push(mode),
  });
}

export interface InterpExprPairOpts {
  readonly name?: string;
  readonly nestedName?: string;
  readonly fmtName?: string;
  readonly open: string;
  readonly close: string;
  readonly outerClose?: string;
  /** Support `:format_spec` at top level of brace interpolation (`"nested"` also allows nested `{...}` inside the format spec, as in Python f-strings). */
  readonly formatSpec?: boolean | "nested";
}

/** Creates an interpolation expression delimiter pair with optional `:format_spec` mode. */
export function interpExprPair(g: GrammarBuilder, opts: InterpExprPairOpts) {
  const outerClose = opts.outerClose ?? opts.close;
  const fmt = opts.formatSpec
    ? g.mode(opts.fmtName ?? `${opts.name ?? "interpExpr"}Fmt`).defaultKind("esc").onNewline(g.pop())
    : undefined;
  const pair = g.delimPair({
    name: opts.name ?? "interpExpr",
    nestedName: opts.nestedName ?? "interpNested",
    open: opts.open,
    close: opts.close,
    outerClose,
    outerCloseKind: "kwd",
    innerPairs: fmt
      ? [
          ["(", ")"],
          ["[", "]"],
        ]
      : undefined,
    outerExtra: fmt
      ? [
          lit("::", "punct"),
          rule(p.seq(":", p.notLook("=")).emit("punct"), {
            trans: g.to(fmt),
          }),
        ]
      : undefined,
  });
  fmt?.rules(
    lit(outerClose, "kwd", { trans: g.pop() }),
    ...(opts.formatSpec === "nested"
      ? [lit(opts.open, "kwd", { trans: g.push(pair.outer) })]
      : []),
  );
  return pair;
}

/** Skips whitespace and optional comments (for trivia-aware lookahead checks). */
export function skipTrivia(opts?: {
  readonly block?: readonly [string, string];
  readonly line?: string | readonly string[];
  readonly newlines?: boolean;
}): Pattern {
  const ws = opts?.newlines ? cs.of(" \t\r\n") : cs.ws;
  const parts: Pattern[] = [p.span(ws, { min: 1 })];
  if (opts?.block) parts.push(blockCommentSkip(opts.block[0], opts.block[1]));
  if (opts?.line) {
    const lits = typeof opts.line === "string" ? [opts.line] : opts.line;
    for (const l of lits) parts.push(lineCommentSkip(l));
  }
  return p.repeat(p.choice(...parts));
}

/** Builds a lookahead pattern that demotes a soft keyword when followed by punctuation/operators (comment-safe). */
export function softDemotePattern(
  chars: string,
  opts?: {
    readonly keepEol?: boolean;
    readonly blockComment?: readonly [string, string];
    readonly lineComment?: string | readonly string[];
  },
): Pattern {
  const lineLits = opts?.lineComment
    ? typeof opts.lineComment === "string"
      ? [opts.lineComment]
      : opts.lineComment
    : [];
  const blockOpen = opts?.blockComment?.[0];

  // Guard any multi-char comment opener whose first byte appears in `chars` (e.g. `//`, `/*`, `--`, `(*`).
  const guardsByLead = new Map<string, string[]>();
  const addOpener = (opener: string | undefined) => {
    if (!opener || opener.length < 2) return;
    const lead = opener[0]!;
    if (!chars.includes(lead)) return;
    const tail = opener.slice(1);
    let list = guardsByLead.get(lead);
    if (!list) {
      list = [];
      guardsByLead.set(lead, list);
    }
    if (!list.includes(tail)) list.push(tail);
  };
  addOpener(blockOpen);
  for (const l of lineLits) addOpener(l);

  const plainChars = [...chars].filter((c) => !guardsByLead.has(c)).join("");
  const alts: Pattern[] = [];
  if (plainChars.length > 0) alts.push(p.char(cs.of(plainChars)));
  for (const [lead, tails] of guardsByLead) {
    tails.sort((a, b) => b.length - a.length);
    const guardPat =
      tails.every((s) => s.length === 1)
        ? p.char(cs.of(tails.join("")))
        : p.choice(...tails);
    alts.push(p.seq(lead, p.notLook(guardPat)));
  }
  if (!opts?.keepEol) alts.push(p.atEol());

  const core = alts.length === 1 ? alts[0]! : p.choice(...alts);
  if (opts?.blockComment) {
    return p.seq(skipTrivia({ block: opts.blockComment }), core);
  }
  return core;
}
