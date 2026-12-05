import {
  esc,
  blockComment,
  cs,
  defineLang,
  hyphenIdent,
  ident,
  lineComment,
  lit,
  nextRune,
  number,
  p,
  type PatInput,
  type Pattern,
  rule,
  sigilHyphen,
  string,
  words,
} from "../dsl/index.ts";

const typstKwds = [
  "let",
  "set",
  "show",
  "import",
  "include",
  "if",
  "else",
  "for",
  "in",
  "while",
  "break",
  "continue",
  "return",
  "and",
  "or",
  "not",
  "as",
  "context",
] as const;
const typstConsts = ["true", "false", "none", "auto"] as const;

const typstKwdTable = words({ kwd: typstKwds });
const typstConstTable = words({ const: typstConsts });
const typstTable = typstKwdTable.add({ const: typstConsts });

const hashWord = (key: (pat: PatInput) => Pattern) =>
  p.seq("#", key(p.seq(p.char(cs.identStart), p.span(cs.hyphenIdent))));

export default defineLang(
  {
    name: "typst",
    aliases: ["typ"],
    group: "docs",
    extensions: ["typ", "typst"],
  },
  (g) => {
    const markup = g.mode("markup");
    const markupNested = g.mode("markupNested");
    const markupArg = g.mode("markupArg");
    const afterHash = g.mode("afterHash");
    const code = g.mode("code");
    const stmtCode = g.mode("stmtCode");
    const math = g.mode("math");
    const afterDot = g.afterDot({ cont: cs.hyphenIdent });

    const shared = (topLevel: boolean) =>
      [
        rule(
          p
            .seq(p.span(cs.of("="), { min: 1 }), p.spaceOrEof(), p.span(cs.not("\n")))
            .emit("section"),
          { atLineStart: true },
        ),
        lineComment("//", { prevNot: cs.of(":") }),
        blockComment("/*", "*/", { nested: true }),
        rule(
          p.fenced({
            fence: p.span(cs.of("`"), { min: 3 }),
            info: (lang) =>
              lang(
                p.seq(
                  p.look(p.char(cs.identStart)),
                  p.span(cs.not(cs.allWs, "`"), { min: 1 }),
                ),
              ).emit("type"),
            newline: p.seq(p.span(cs.ws), p.newline()),
            maxLead: 16,
            fenceKind: "kwd",
          }),
        ),
        string("`", { triple: true, multiline: true, escape: esc.none }),
        string("`", { multiline: true, escape: esc.none }),
        lit("$", "kwd", { trans: g.push(math) }),
        sigilHyphen("@", { emit: "var" }),
        ...(topLevel
          ? [
              rule(p.classifySpan(hashWord, typstKwdTable, "plain", { requireHit: true }), {
                trans: g.push(stmtCode),
              }),
              rule(p.classifySpan(hashWord, typstConstTable, "plain", { requireHit: true })),
            ]
          : [rule(p.classifySpan(hashWord, typstTable, "plain", { requireHit: true }))]),
        sigilHyphen("#", {
          emit: "func",
          trans: g.push(afterHash),
        }),
        lit("#", "kwd", { trans: g.push(afterHash) }),
      ] as const;

    const codeShared = [
      ...shared(false),
      string('"', { multiline: true, escape: esc.backslash("uBrace") }),
      lit(["(", "{"], "punct", { trans: g.push(code) }),
      lit("[", "punct", { trans: g.push(markupArg) }),
      lit([")", "}", "]"], "punct", { trans: g.pop(markup) }),
      hyphenIdent({
        prevNot: cs.hyphenIdent,
        table: typstTable,
        callParen: true,
        checks: [{ when: "onFallback", match: ":", emit: "prop", noSpace: true }],
        fallback: "var",
      }),
      number({
        prevNot: cs.hyphenIdent,
        suffix: p.choice("pt", "mm", "cm", "in", "em", "fr", "deg", "rad", "%"),
      }),
      lit("..", "punct"),
      lit(".", "punct", { trans: g.push(afterDot) }),
      lit([",", ":"], "punct"),
      lit(["+", "-", "*", "/", "=", "<", ">", "!", "&", "|"], "oper"),
    ] as const;

    const markupEmphasis = [
      rule(
        p
          .seq(
            "*",
            p.notLook(p.char(cs.allWs.union("*"))),
            p.span(cs.not("*\n"), { min: 1 }),
            "*",
          )
          .emit("kwd"),
      ),
      rule(
        p
          .seq(
            "_",
            p.notLook(p.char(cs.allWs.union("_"))),
            p.span(cs.not("_\n"), { min: 1 }),
            "_",
            p.notLook(p.char(cs.identCont)),
          )
          .emit("type"),
        { prevNot: cs.identCont },
      ),
    ] as const;

    markup.skipSpaces().rules(
      nextRune("\\", "esc"),
      ...shared(true),
      ...markupEmphasis,
      lit("[", undefined, { trans: g.push(markupNested) }),
      lit("]", undefined, { trans: g.pop(markup) }),
      hyphenIdent({ prevNot: cs.hyphenIdent }),
    );

    markupNested.skipSpaces().rules(
      nextRune("\\", "esc"),
      ...shared(true),
      ...markupEmphasis,
      lit("[", undefined, { trans: g.push(markupNested) }),
      lit("]", undefined, { trans: g.pop(markup) }),
      hyphenIdent({ prevNot: cs.hyphenIdent }),
    );

    markupArg.skipSpaces().rules(
      nextRune("\\", "esc"),
      ...shared(true),
      ...markupEmphasis,
      lit("[", undefined, { trans: g.push(markupNested) }),
      lit("]", "punct", { trans: g.pop(markup) }),
      hyphenIdent({ prevNot: cs.hyphenIdent }),
    );

    const afterHashDot = g.mode("afterHashDot");
    afterHashDot
      .onNewline(g.pop(markup))
      .onDefault(g.popReconsume())
      .rules(
        hyphenIdent({
          callParen: true,
          fallback: "prop",
          trans: g.to(afterHash),
        }),
      );

    afterHash
      .onNewline(g.pop(markup))
      .onDefault(g.popReconsume())
      .rules(
        lit(["(", "{"], "punct", { trans: g.push(code, { returnTo: afterHash }) }),
        lit("[", "punct", { trans: g.push(markupArg, { returnTo: afterHash }) }),
        lit(".", "punct", { trans: g.to(afterHashDot) }),
      );

    code.skipSpaces().rules(lit(";", "punct"), ...codeShared);

    stmtCode
      .skipSpaces()
      .onNewline(g.pop(markup))
      .rules(lit(";", "punct", { trans: g.pop(markup) }), ...codeShared);

    math.rules(
      lit("$", "kwd", { trans: g.pop(markup) }),
      lineComment("//"),
      string('"', { multiline: true, escape: esc.backslash("uBrace") }),
      number(),
      ident({ start: cs.alpha, cont: cs.alnum, callParen: true, fallback: "var" }),
      lit(["^", "_", "+", "-", "=", "<", ">", "*", "/", "&", "|", "!"], "oper"),
      lit(["(", ")", "[", "]", "{", "}", ",", ";"], "punct"),
    );
  },
);
