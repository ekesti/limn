import {
  blockComment,
  cs,
  ident,
  lit,
  markupLang,
  p,
  rule,
  skip,
  type SyntaxRule,
  type Trans,
  words,
} from "../dsl/index.ts";

const csExprSkip = skip()
  .quote('"')
  .quote("'")
  .lineComment("//")
  .blockComment("/*", "*/");

const RAZOR_CODE_DIRECTIVES = words({ kwd: "code functions" });
const RAZOR_SECTION_WORD = words({ kwd: "section" });
const RAZOR_USING_WORD = words({ kwd: "using" });
const RAZOR_AWAIT_WORD = words({ kwd: "await" });
const RAZOR_AFTER_BLOCK_WORDS = words({ kwd: "else catch finally while" });

const RAZOR_LINE_DIRECTIVES = words({
  kwd: "addTagHelper attribute implements inherits inject layout model namespace page preservewhitespace removeTagHelper rendermode tagHelperPrefix typeparam using",
});

const RAZOR_CTRL_DIRECTIVES = words({
  kwd: "catch do else finally for foreach if lock switch try while",
});

function razorParenExpr(tr?: Trans): SyntaxRule {
  return rule(
    p.seq(
      p.lit("@(").emit("punct"),
      p.balanced("(", ")", {
        skip: csExprSkip,
        body: { embedLookup: "cs" },
        closeKind: "punct",
      }),
    ),
    { prevNot: cs.identCont, ...(tr ? { trans: tr } : undefined) },
  );
}

function razorImplicitExpr(tr?: Trans): SyntaxRule {
  return rule(
    p.seq(
      p.lit("@").emit("punct"),
      p
        .seq(
          p.ident(),
          p.repeat(
            p.choice(
              p.seq(p.choice("?.", "."), p.ident()),
              p.seq("(", p.balanced("(", ")", { skip: csExprSkip, requireClose: true })),
              p.seq("[", p.balanced("[", "]", { skip: csExprSkip, requireClose: true })),
            ),
          ),
        )
        .embedLookup("cs"),
    ),
    { prevNot: cs.identCont, ...(tr ? { trans: tr } : undefined) },
  );
}

export default markupLang({
  name: "razor",
  aliases: ["cshtml"],
  extensions: ["razor", "cshtml"],
  embedTags: true,
  directives: ["@", "asp-"],
  extend: (g, ctx) => {
    const razorBlock = g.mode("razorBlock");
    const razorCtrlHead = g.mode("razorCtrlHead");
    const razorAfterBlock = g.mode("razorAfterBlock");

    const codeBlockRule = rule(
      p.seq(
        p.classifySpan((key) => p.seq("@", key(p.ident())), RAZOR_CODE_DIRECTIVES, "plain", {
          requireHit: true,
        }),
        p.span(cs.allWs),
        p.lit("{").emit("punct"),
        p.balanced("{", "}", {
          skip: csExprSkip,
          body: { embedLookup: "cs" },
          closeKind: "punct",
        }),
      ),
      { prevNot: cs.identCont },
    );

    const braceCodeRule = rule(
      p.seq(
        p.lit("@{").emit("punct"),
        p.balanced("{", "}", {
          skip: csExprSkip,
          body: { embedLookup: "cs" },
          closeKind: "punct",
        }),
      ),
      { prevNot: cs.identCont },
    );

    const sectionRule = rule(
      p.seq(
        p.classifySpan((key) => p.seq("@", key(p.ident())), RAZOR_SECTION_WORD, "plain", {
          requireHit: true,
        }),
        p.span(cs.ws, { min: 1 }),
        p.ident().emit("func"),
      ),
      { prevNot: cs.identCont, trans: g.push(razorCtrlHead) },
    );

    const usingBlockRule = rule(
      p.seq(
        p.classifySpan((key) => p.seq("@", key(p.ident())), RAZOR_USING_WORD, "plain", {
          requireHit: true,
        }),
        p.look(p.limit(64, p.seq(p.span(cs.allWs), "("))),
      ),
      { prevNot: cs.identCont, trans: g.push(razorCtrlHead) },
    );

    const lineDirectiveRule = rule(
      p.seq(
        p.classifySpan((key) => p.seq("@", key(p.ident())), RAZOR_LINE_DIRECTIVES, "plain", {
          requireHit: true,
        }),
        p.span(cs.not("\n")).embedLookup("cs"),
      ),
      { prevNot: cs.identCont },
    );

    const awaitRule = rule(
      p.seq(
        p.classifySpan((key) => p.seq("@", key(p.ident())), RAZOR_AWAIT_WORD, "plain", {
          requireHit: true,
        }),
        p.span(cs.ws, { min: 1 }),
        p
          .seq(
            p.ident(),
            p.repeat(
              p.choice(
                p.seq(p.choice("?.", "."), p.ident()),
                p.seq("(", p.balanced("(", ")", { skip: csExprSkip, requireClose: true })),
                p.seq("[", p.balanced("[", "]", { skip: csExprSkip, requireClose: true })),
              ),
            ),
          )
          .embedLookup("cs"),
      ),
      { prevNot: cs.identCont },
    );

    const ctrlDirectiveRule = rule(
      p.classifySpan((key) => p.seq("@", key(p.ident())), RAZOR_CTRL_DIRECTIVES, "plain", {
        requireHit: true,
      }),
      { prevNot: cs.identCont, trans: g.push(razorCtrlHead) },
    );

    razorCtrlHead
      .skipSpaces()
      .onDefault(g.popReconsume())
      .rules(
        lit("if", "kwd", { nextIn: cs.allWs.union("(") }),
        rule(
          p.seq(
            p.lit("(").emit("punct"),
            p.balanced("(", ")", {
              skip: csExprSkip,
              body: { embedLookup: "cs" },
              closeKind: "punct",
            }),
          ),
        ),
        lit("{", "punct", { trans: g.to(razorBlock) }),
      );

    razorAfterBlock
      .skipSpaces()
      .onNewline(g.pop())
      .onDefault(g.popReconsume())
      .rules(
        ident({
          table: RAZOR_AFTER_BLOCK_WORDS,
          requireTableHit: true,
          trans: g.to(razorCtrlHead),
        }),
      );

    const razorComment = blockComment("@*", "*@");
    const razorEscape = lit("@@", "esc");

    const templateRules: SyntaxRule[] = [
      razorComment,
      razorEscape,
      codeBlockRule,
      braceCodeRule,
      razorParenExpr(),
      sectionRule,
      usingBlockRule,
      lineDirectiveRule,
      awaitRule,
      ctrlDirectiveRule,
      razorImplicitExpr(),
    ];

    razorBlock.rules(
      lit("}", "punct", { trans: g.to(razorAfterBlock) }),
      ...templateRules,
      ...ctx.rootRules,
    );

    const attrRules: SyntaxRule[] = [
      razorComment,
      razorEscape,
      razorParenExpr(),
    ];

    const attrDbl = g.mode("razorAttrDbl");
    const attrSgl = g.mode("razorAttrSgl");
    attrDbl
      .defaultKind("str")
      .rules(
        lit('"', "str", { trans: g.pop() }),
        razorComment,
        razorEscape,
        razorParenExpr(),
        razorImplicitExpr(),
      );
    attrSgl
      .defaultKind("str")
      .rules(
        lit("'", "str", { trans: g.pop() }),
        razorComment,
        razorEscape,
        razorParenExpr(),
        razorImplicitExpr(),
      );

    return {
      root: templateRules,
      attrs: attrRules,
      attrStrings: [
        lit('"', "str", { trans: g.to(attrDbl) }),
        lit("'", "str", { trans: g.to(attrSgl) }),
      ],
      attrVal: [
        blockComment("@*", "*@", { trans: g.pop() }),
        razorParenExpr(g.pop()),
        razorImplicitExpr(g.pop()),
      ],
    };
  },
});
