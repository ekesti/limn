import type { GrammarBuilder, ModeBuilder } from "./builder.ts";
import { type CharSet, cs } from "./charset.ts";
import { p, type Pattern } from "./pattern.ts";
import {
  blockComment,
  ident,
  identRule,
  lit,
  type ModeRef,
  rule,
  type SyntaxRule,
  type Trans,
  type WordCheckInput,
} from "./rules.ts";
import type { WordTable } from "./words.ts";
import { skip } from "./skip.ts";

/** Context provided by language templates (such as `codeLang`) to composable constructs. */
export interface CodeContext {
  readonly root: ModeRef;
  readonly afterDot?: ModeRef;
  readonly interpExpr?: ModeRef;
  readonly typeParams?: ModeRef;
  readonly typeExpect?: ModeRef;
  readonly typeListExpect?: ModeRef;
  readonly typeGroupParen?: ModeBuilder;
  readonly typeGroupBracket?: ModeBuilder;
  readonly fnParams?: ModeRef;
  readonly funcAfterName?: ModeRef;
  readonly docComment?: SyntaxRule;
  readonly start: CharSet;
  readonly cont: CharSet;
  readonly table: WordTable;
  readonly inheritRoot: (
    mode: ModeBuilder,
    opts?: {
      readonly prefix?: readonly SyntaxRule[];
      readonly beforePunct?: readonly SyntaxRule[];
    },
  ) => void;
  readonly onWord: (word: string | readonly string[], tr: Trans) => void;
  readonly addCheck: (...checks: readonly WordCheckInput[]) => void;
  readonly nonTypeTable: () => WordTable;
}

export interface CPreprocOpts {
  /** Directives followed by `<header>` or `"header"` include paths (default: `["include"]`). */
  readonly includeDirectives?: readonly string[];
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
  const includeDirectives = opts?.includeDirectives ?? ["include_next", "include"];
  const textDirectives = opts?.textDirectives ?? ["error", "warning"];
  const textPragmas = opts?.textPragmas ?? ["mark"];
  const lineContinuation = opts?.lineContinuation ?? true;

  const ppLine = g.mode("ppLine").skipSpaces().onNewline(g.to(ctx.root));
  const ppInclude = g
    .mode("ppInclude")
    .skipSpaces()
    .onNewline(g.to(ctx.root))
    .onDefault(g.toReconsume(ppLine));
  ppInclude.rules(
    blockComment("/*", "*/"),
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
      p
        .seq("#", p.span(cs.ws), p.choice(...includeDirectives), p.notLook(p.char(cs.identCont)))
        .emit("kwd"),
      { atLineStart: true, trans: g.to(ppInclude) },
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

/** Doc-comment rule (`/** ... *\/`, excluding `/**\/` and `/*** ...`) embedding a doc-comment dialect. */
export function docCommentRule(g: GrammarBuilder, target: string): SyntaxRule {
  const docClose = g
    .mode("docClose")
    .onDefault(g.popReconsume())
    .rules(lit("*/", "cmnt", { trans: g.pop() }));
  return rule(
    p.seq(
      p.seq("/", "*", "*").emit("cmnt"),
      p.notLook(p.char(cs.of("/*"))),
      p.until("*/", { body: { embed: target, fallback: "cmnt" } }),
    ),
    { trans: g.push(docClose) },
  );
}

/** Block comment whose open and close delimiters only match when alone on a line (e.g. MATLAB `%{` / `%}`). */
export function lineBlockComment(
  g: GrammarBuilder,
  open: string,
  close: string,
  opts?: { readonly name?: string; readonly nested?: boolean },
): SyntaxRule {
  const mode = g.mode(opts?.name ?? "blockCmnt").defaultKind("cmnt");
  mode.rules(
    rule(p.seq("\n", p.span(cs.ws), close, p.span(cs.ws), p.atEol()).emit("cmnt"), {
      trans: g.pop(),
    }),
    ...(opts?.nested
      ? [
          rule(p.seq("\n", p.span(cs.ws), open, p.span(cs.ws), p.atEol()).emit("cmnt"), {
            trans: g.push(mode),
          }),
        ]
      : []),
    lit("\n", "cmnt"),
  );
  return rule(p.seq(open, p.span(cs.ws), p.atEol()).emit("cmnt"), {
    atLineStart: true,
    trans: g.push(mode),
  });
}

/** Skips whitespace and optional comments (for trivia-aware lookahead checks). */
export function skipTrivia(opts?: {
  readonly block?: readonly [string, string];
  readonly line?: string | readonly string[];
  readonly newlines?: boolean;
}): Pattern {
  const ws = opts?.newlines ? cs.allWs : cs.ws;
  let s = skip().pat(p.span(ws, { min: 1 }));
  if (opts?.block) s = s.blockComment(opts.block[0], opts.block[1]);
  if (opts?.line) s = s.lineComment(opts.line);
  return p.repeat(s);
}

export interface SoftDemoteOpts {
  readonly keepEol?: boolean;
  readonly blockComment?: readonly [string, string];
  readonly lineComment?: string | readonly string[];
  /**
   * Preserves keywords before spaced prefix unary `!`, `-`, `+` (e.g. `when !ok`, `when -i`,
   * `yield +2`, `as -1`) while still demoting binary/postfix forms (`!=`, `- 1`, `-=`, `foo-1`,
   * `foo!.bar`). Always pairs with `noSpace: true` on the resulting `WordCheckInput`.
   */
  readonly allowUnary?: boolean;
  readonly skipTable?: WordTable;
}

function buildCommentGuards(
  chars: string,
  opts?: Pick<SoftDemoteOpts, "blockComment" | "lineComment">,
): Map<string, string[]> {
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
  return guardsByLead;
}

function guardedLeadPat(lead: string, tails: readonly string[]): Pattern {
  const sorted = [...tails].sort((a, b) => b.length - a.length);
  const guardPat = sorted.every((s) => s.length === 1)
    ? p.char(cs.of(sorted.join("")))
    : p.choice(...sorted);
  return p.seq(lead, p.notLook(guardPat));
}

const UNARY_BANG_DEMOTE = p.look(p.choice(p.atEol(), p.char(cs.of("=.;)],:}?"))));
const BINARY_SIGN_DEMOTE = p.look(p.choice(p.atEol(), p.char(cs.allWs.union("=;)],:}"))));

/** Builds a word check that demotes a soft keyword when followed by punctuation/operators (comment-safe). */
export function softDemoteCheck(chars: string, opts?: SoftDemoteOpts): WordCheckInput {
  const guardsByLead = buildCommentGuards(chars, opts);

  if (!opts?.allowUnary) {
    const plainChars = [...chars].filter((c) => !guardsByLead.has(c)).join("");
    const alts: Pattern[] = [];
    if (plainChars.length > 0) alts.push(p.char(cs.of(plainChars)));
    for (const [lead, tails] of guardsByLead) {
      alts.push(guardedLeadPat(lead, tails));
    }
    if (!opts?.keepEol) alts.push(p.atEol());
    const core = alts.length === 1 ? alts[0]! : p.choice(...alts);
    const match = opts?.blockComment
      ? p.seq(skipTrivia({ block: opts.blockComment }), core)
      : core;
    return { when: "onTableHit", skipTable: opts?.skipTable, match, emit: "plain" };
  }

  const hasBang = chars.includes("!");
  const hasMinus = chars.includes("-");
  const hasPlus = chars.includes("+");
  const baseChars = [...chars].filter((c) => c !== "!" && c !== "-" && c !== "+").join("");
  const plainChars = [...baseChars].filter((c) => !guardsByLead.has(c)).join("");

  const commonAlts: Pattern[] = [];
  if (plainChars.length > 0) commonAlts.push(p.char(cs.of(plainChars)));
  for (const [lead, tails] of guardsByLead) {
    if (lead === "!" || lead === "-" || lead === "+") continue;
    commonAlts.push(guardedLeadPat(lead, tails));
  }
  if (!opts.keepEol) commonAlts.push(p.atEol());

  const signAttached = (op: "-" | "+"): Pattern => {
    const tails = guardsByLead.get(op);
    return tails ? guardedLeadPat(op, tails) : p.lit(op);
  };
  const signSpaced = (op: "-" | "+"): Pattern => {
    const tails = guardsByLead.get(op);
    if (tails?.includes(op)) {
      return p.seq(guardedLeadPat(op, tails), BINARY_SIGN_DEMOTE);
    }
    return p.seq(tails ? guardedLeadPat(op, tails) : op, p.opt(op), BINARY_SIGN_DEMOTE);
  };

  const attachedAlts: Pattern[] = [...commonAlts];
  if (hasBang) attachedAlts.push(guardsByLead.has("!") ? guardedLeadPat("!", guardsByLead.get("!")!) : p.lit("!"));
  if (hasMinus) attachedAlts.push(signAttached("-"));
  if (hasPlus) attachedAlts.push(signAttached("+"));

  const spacedAlts: Pattern[] = [...commonAlts];
  if (hasBang) spacedAlts.push(p.seq("!", UNARY_BANG_DEMOTE));
  if (hasMinus) spacedAlts.push(signSpaced("-"));
  if (hasPlus) spacedAlts.push(signSpaced("+"));

  let triviaUnit = skip().pat(p.span(cs.ws, { min: 1 }));
  if (opts.blockComment) triviaUnit = triviaUnit.blockComment(opts.blockComment[0], opts.blockComment[1]);
  const spacedTrivia = p.repeat(triviaUnit, 1);

  const attachedCore = attachedAlts.length === 1 ? attachedAlts[0]! : p.choice(...attachedAlts);
  const spacedCore = spacedAlts.length === 1 ? spacedAlts[0]! : p.choice(...spacedAlts);
  const match = p.choice(p.seq(spacedTrivia, spacedCore), attachedCore);

  return {
    when: "onTableHit",
    skipTable: opts.skipTable,
    match,
    emit: "plain",
    noSpace: true,
  };
}

/**
 * C-style `Type[<T>][?][[]] name` declaration highlighting for Java, Dart, C#, and Vala.
 * Registers word check(s) on `rootIdent` and pushes `typeParams` for generic type arguments.
 */
export function cStyleDeclTypes(
  g: GrammarBuilder,
  ctx: CodeContext,
  opts: {
    readonly start?: CharSet;
    readonly cont?: CharSet;
    readonly nonDeclNext: readonly string[];
    readonly genericNonDeclNext?: readonly string[];
    readonly nullable?: boolean;
    readonly arrays?: boolean;
    readonly variadic?: boolean;
    /**
     * Placement strategy on `rootIdent`:
     * - `"split"` (default): separate `beforeTable` `<...>` check + `onFallback` non-generic check (2 check slots, 0 extra tables).
     * - `"beforeTable"`: single merged `beforeTable` check skipping keywords/constants (1 check slot; catches builtin & `camelType` generics).
     * - `"onFallback"`: single merged `onFallback` check (1 check slot, 0 extra tables; when no `camelType` or generic builtin types).
     */
    readonly mode?: "split" | "beforeTable" | "onFallback";
  },
): void {
  const start = opts.start ?? cs.identStart;
  const cont = opts.cont ?? cs.identCont;
  const identPat = p.seq(p.char(start), p.span(cont));
  const suffixParts: Pattern[] = [];
  if (opts.nullable) suffixParts.push(p.opt("?"));
  if (opts.arrays) suffixParts.push(p.repeat(p.seq(p.span(cs.ws), "[", p.span(cs.ws), "]")));
  if (opts.variadic) suffixParts.push(p.opt(p.seq(p.span(cs.ws), "...")));
  const buildNextIdent = (excluded: readonly string[]): Pattern =>
    p.seq(
      ...suffixParts,
      p.span(cs.ws, { min: 1 }),
      p.notLook(p.seq(p.choice(...excluded), p.notLook(p.char(cont)))),
      identPat,
    );
  const nextIdent = buildNextIdent(opts.nonDeclNext);
  const genericNextIdent = opts.genericNonDeclNext
    ? buildNextIdent(opts.genericNonDeclNext)
    : nextIdent;
  const genericBalanced = p.balanced("<", ">", {
    requireClose: true,
    stop: cs.of("\n;{}"),
  });
  const genericPat = p.seq("<", genericBalanced, genericNextIdent);
  const typeAngleOpen = g
    .mode("typeAngleOpen")
    .onNewline(g.pop())
    .onDefault(g.popReconsume())
    .rules(lit("<", "oper", { trans: g.to(ctx.typeParams!) }));

  const mode = opts.mode ?? "split";
  if (mode === "split") {
    ctx.addCheck(
      {
        when: "beforeTable",
        match: p.limit(128, genericPat),
        emit: "type",
        noSpace: true,
        trans: g.push(typeAngleOpen),
      },
      {
        when: "onFallback",
        match: p.limit(128, nextIdent),
        emit: "type",
        noSpace: true,
      },
    );
  } else if (mode === "beforeTable") {
    ctx.addCheck({
      when: "beforeTable",
      skipTable: ctx.nonTypeTable(),
      match: p.limit(128, p.choice(genericPat, nextIdent)),
      emit: "type",
      noSpace: true,
      trans: g.push(typeAngleOpen),
    });
  } else {
    ctx.addCheck({
      when: "onFallback",
      match: p.limit(128, p.choice(genericPat, nextIdent)),
      emit: "type",
      noSpace: true,
      trans: g.push(typeAngleOpen),
    });
  }
}

/** Objective-C / Objective-C++ method signature rule (`- (Result *)run:(Arg *)arg;`). */
export function objcMethodRule(
  g: GrammarBuilder,
  opts: { readonly table: WordTable; readonly cpp?: boolean },
): SyntaxRule {
  const cmnts = [
    rule(p.seq("//", p.span(cs.not("\n"))).emit("cmnt")),
    rule(p.seq("/*", p.until("*/", { consumeClose: true })).emit("cmnt")),
  ] as const;
  const identPat = p.seq(p.char(cs.identStart), p.span(cs.identCont));
  const objcRetType = g.mode("objcRetType");
  const objcMethodSig = g.mode("objcMethodSig");
  const objcParamType = g.mode("objcParamType");
  const objcParamName = g.mode("objcParamName");

  const typeOps = opts.cpp ? ["*", "&", "<", ">"] : ["*", "<", ">"];
  const typePunct = opts.cpp ? ["::", ",", "[", "]"] : [",", "[", "]"];
  const typeRules = (onClose: ModeRef): readonly SyntaxRule[] => [
    ...cmnts,
    lit(")", "punct", { trans: g.to(onClose) }),
    lit(typeOps, "oper"),
    lit(typePunct, "punct"),
    identRule({ table: opts.table, fallback: "type" }).toRule(),
  ];

  objcRetType.skipSpaces().onNewline(g.stay()).onDefault(g.popReconsume()).rules(...typeRules(objcMethodSig));
  objcParamType.skipSpaces().onNewline(g.stay()).onDefault(g.popReconsume()).rules(...typeRules(objcParamName));
  objcParamName
    .skipSpaces()
    .onNewline(g.stay())
    .onDefault(g.toReconsume(objcMethodSig))
    .rules(...cmnts, rule(identPat.emit("var"), { trans: g.to(objcMethodSig) }));
  objcMethodSig
    .skipSpaces()
    .onNewline(g.stay())
    .onDefault(g.popReconsume())
    .rules(
      ...cmnts,
      lit([";", "{"], "punct", { trans: g.pop() }),
      lit(":", "punct"),
      lit("(", "punct", { trans: g.to(objcParamType) }),
      rule(identPat.emit("func")),
    );

  return rule(
    p.seq(p.char(cs.of("-+")).emit("oper"), p.span(cs.ws), p.lit("(").emit("punct")),
    { atLineStart: true, trans: g.push(objcRetType) },
  );
}

/** CSS / SCSS / Sass attribute selector rule (`[data-state=on]`, `[href^="https" i]`). */
export function cssAttrSelector(
  g: GrammarBuilder,
  opts: {
    readonly prefix?: string;
    readonly start: CharSet;
    readonly cont: CharSet;
    readonly comments: readonly SyntaxRule[];
    readonly strings: readonly SyntaxRule[];
  },
): SyntaxRule {
  const pfx = opts.prefix ?? "";
  const attrSel = g.mode(`${pfx}attrSel`);
  const attrVal = g.mode(`${pfx}attrVal`);
  attrSel
    .skipSpaces()
    .onDefault(g.popReconsume())
    .rules(
      ...opts.comments,
      lit("]", "punct", { trans: g.pop() }),
      lit(["~=", "|=", "^=", "$=", "*=", "="], "oper", { trans: g.to(attrVal) }),
      lit("|", "oper"),
      rule(p.seq(p.char(opts.start), p.span(opts.cont)).emit("prop")),
    );
  attrVal
    .skipSpaces()
    .onDefault(g.popReconsume())
    .rules(
      ...opts.comments,
      lit("]", "punct", { trans: g.pop() }),
      ...opts.strings,
      rule(p.seq(p.char(cs.of("iIsS")), p.notLook(p.char(opts.cont))).emit("kwd")),
      rule(p.span(cs.not(cs.allWs, "]\"'"), { min: 1 }).emit("str")),
    );
  return lit("[", "punct", { trans: g.push(attrSel) });
}
