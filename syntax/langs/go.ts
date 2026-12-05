import { codeLang, cs, esc, hexFloat, identRule, lit, p, rule, strSpec, type SyntaxRule, type Trans, words } from "../dsl/index.ts";

const GO_KEYWORDS =
  "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var";
const GO_TYPES =
  "any bool byte comparable complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr";
const GO_CONSTS = "true false nil iota";

const goTable = words({ kwd: GO_KEYWORDS, type: GO_TYPES, const: GO_CONSTS });
const goIdentPat = p.seq(p.char(cs.identStart), p.span(cs.identCont));
const goOptBlockCmnt = p.repeat(
  p.choice(p.span(cs.ws, { min: 1 }), p.seq("/*", p.until("*/", { consumeClose: true }))),
);
const goPkgQualLook = p.look(p.seq(".", p.char(cs.identStart)));
const goTypeStartLook = p.look(
  p.seq(p.span(cs.ws, { min: 1 }), p.choice(p.char(cs.identStart), "*", "[", "<-", "...")),
);
const goMultiParamNameLook = p.limit(
  128,
  p.seq(
    p.span(cs.ws),
    ",",
    p.span(cs.allWs),
    p.repeat(p.seq(goIdentPat, p.span(cs.ws), ",", p.span(cs.allWs))),
    goIdentPat,
    goTypeStartLook,
  ),
);

export default codeLang({
  name: "go",
  aliases: ["golang"],
  group: "systems",
  extensions: ["go"],
  rules: (g, ctx) => {
    const goComments = [
      rule(p.seq("//", p.span(cs.not("\n"))).emit("cmnt")),
      rule(p.seq("/*", p.until("*/", { consumeClose: true })).emit("cmnt")),
    ] as const;

    const goType = g.mode("goType");
    const goTypeAfter = g.mode("goTypeAfter");
    const goTypeBracket = g.mode("goTypeBracket");
    const goStructLine = g.mode("goStructLine");
    const goIfaceBody = g.mode("goIfaceBody");
    const goFuncHead = g.mode("goFuncHead");
    const goFuncAfterName = g.mode("goFuncAfterName");
    const goParamList = g.mode("goParamList");
    const goFuncRet = g.mode("goFuncRet");
    const goVarDecl = g.mode("goVarDecl");
    const typeGroupLine = g.mode("typeGroupLine");
    const typeGroup = g.mode("typeGroup");
    const typeGroupBrace = g.mode("typeGroupBrace");

    const goStructHead = g
      .mode("goStructHead")
      .skipSpaces()
      .onDefault(g.popReconsume())
      .rules(...goComments, lit("{", "punct", { trans: g.to(goStructLine) }));

    const goIfaceHead = g
      .mode("goIfaceHead")
      .skipSpaces()
      .onDefault(g.popReconsume())
      .rules(...goComments, lit("{", "punct", { trans: g.to(goIfaceBody) }));

    // Shared Go type-atom starter rules parameterized by transition kind (`to` vs `push`).
    const goTypeStarters = (
      mode: "to" | "push",
      opts?: { readonly extraOps?: readonly string[]; readonly stayChanMap?: boolean },
    ): readonly SyntaxRule[] => {
      const tr = (m: Parameters<typeof g.to>[0]): Trans => (mode === "to" ? g.to(m) : g.push(m));
      const bracketTr =
        mode === "push"
          ? g.push(goTypeBracket, { returnTo: goParamList })
          : opts?.stayChanMap
            ? g.push(goTypeBracket)
            : g.push(goTypeBracket, { returnTo: goType });
      return [
        lit(opts?.extraOps ?? ["<-", "*"], "oper", { trans: opts?.stayChanMap ? undefined : tr(goType) }),
        lit("[", "punct", { trans: bracketTr }),
        rule(p.seq(goIdentPat.emit("var"), goPkgQualLook), opts?.stayChanMap ? undefined : { trans: tr(goType) }),
        identRule({ table: goTable, fallback: "type" })
          .onWords(["chan", "map"], opts?.stayChanMap ? g.stay() : tr(goType))
          .onWord("struct", tr(goStructHead))
          .onWord("interface", tr(goIfaceHead))
          .onWord("func", tr(goFuncHead))
          .trans(tr(goTypeAfter))
          .toRule(),
      ];
    };

    goTypeBracket
      .skipSpaces()
      .onDefault(g.popReconsume())
      .rules(
        ...goComments,
        lit("]", "punct", { trans: g.pop() }),
        lit("[", "punct", { trans: g.push(goTypeBracket) }),
        lit("...", "punct"),
        lit(["<-", "*", "~", "|"], "oper"),
        hexFloat({ sep: "_", suffix: "i" }),
        rule(p.seq(goIdentPat.emit("var"), goPkgQualLook)),
        identRule({ table: goTable, fallback: "type" })
          .onWord("struct", g.push(goStructHead))
          .onWord("interface", g.push(goIfaceHead))
          .onWord("func", g.push(goFuncHead))
          .toRule(),
        lit([",", ".", ":", ";"], "punct"),
      );

    goTypeAfter
      .skipSpaces()
      .onNewline(g.pop())
      .onDefault(g.popReconsume())
      .rules(
        ...goComments,
        lit("[", "punct", { trans: g.to(goTypeBracket) }),
        lit("|", "oper", { trans: g.to(goType) }),
      );

    goType
      .skipSpaces()
      .onNewline(g.pop())
      .onDefault(g.popReconsume())
      .rules(
        ...goComments,
        lit(["...", "."], "punct"),
        ...goTypeStarters("to", { extraOps: ["<-", "*", "~"], stayChanMap: true }),
      );

    goStructLine
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        ...goComments,
        lit("}", "punct", { trans: g.pop() }),
        lit([";", ","], "punct"),
        rule(p.seq("`", p.until("`", { consumeClose: true })).emit("str")),
        lit("*", "oper", { trans: g.push(goType) }),
        rule(p.seq(goIdentPat.emit("prop"), p.look(p.seq(p.span(cs.ws), ",")))),
        rule(
          p.seq(
            goIdentPat.emit("prop"),
            p.look(
              p.seq(
                p.span(cs.ws, { min: 1 }),
                p.notLook(p.choice("\n", "\r", ";", "}", "`", "//", "/*", ",")),
              ),
            ),
          ),
          { trans: g.push(goType) },
        ),
        rule(p.seq(goIdentPat.emit("var"), goPkgQualLook), { trans: g.push(goType) }),
        identRule({ table: goTable, fallback: "type" })
          .onWord("struct", g.push(goStructHead))
          .onWord("interface", g.push(goIfaceHead))
          .trans(g.push(goTypeAfter))
          .toRule(),
      );

    goIfaceBody
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        ...goComments,
        lit("}", "punct", { trans: g.pop() }),
        lit([";", "."], "punct"),
        lit(["~", "|", "*"], "oper"),
        lit("[", "punct", { trans: g.push(goTypeBracket) }),
        rule(p.seq(goIdentPat.emit("func"), p.look(p.seq(goOptBlockCmnt, "("))), {
          trans: g.push(goFuncAfterName),
        }),
        rule(p.seq(goIdentPat.emit("var"), goPkgQualLook)),
        identRule({ table: goTable, fallback: "type" })
          .onWord("struct", g.push(goStructHead))
          .onWord("interface", g.push(goIfaceHead))
          .onWord("func", g.push(goFuncHead))
          .trans(g.push(goTypeAfter))
          .toRule(),
      );

    goParamList
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.popReconsume())
      .rules(
        ...goComments,
        lit(")", "punct", { trans: g.pop() }),
        lit(",", "punct"),
        lit(["...", "."], "punct", { trans: g.push(goType) }),
        rule(p.seq(goIdentPat.emit("var"), p.look(goMultiParamNameLook))),
        rule(p.seq(goIdentPat.emit("var"), goTypeStartLook), { trans: g.push(goType) }),
        ...goTypeStarters("push"),
      );

    goFuncRet
      .skipSpaces()
      .onNewline(g.pop())
      .onDefault(g.popReconsume())
      .rules(...goComments, lit("(", "punct", { trans: g.to(goParamList) }), ...goTypeStarters("to"));

    goFuncAfterName
      .skipSpaces()
      .onNewline(g.pop())
      .onDefault(g.popReconsume())
      .rules(
        ...goComments,
        lit("[", "punct", { trans: g.push(goTypeBracket) }),
        lit("(", "punct", { trans: g.push(goParamList, { returnTo: goFuncRet }) }),
      );

    const goFuncAfterFirstParen = g
      .mode("goFuncAfterFirstParen")
      .skipSpaces()
      .onNewline(g.pop())
      .onDefault(g.toReconsume(goFuncRet))
      .rules(
        ...goComments,
        rule(
          p.seq(
            p.notLook(p.seq("func", p.notLook(p.char(cs.identCont)))),
            goIdentPat.emit("func"),
            p.look(p.seq(goOptBlockCmnt, p.choice("(", "["))),
          ),
          { trans: g.to(goFuncAfterName) },
        ),
      );

    goFuncHead
      .skipSpaces()
      .onNewline(g.pop())
      .onDefault(g.popReconsume())
      .rules(
        ...goComments,
        lit("(", "punct", { trans: g.push(goParamList, { returnTo: goFuncAfterFirstParen }) }),
        rule(goIdentPat.emit("func"), { trans: g.to(goFuncAfterName) }),
      );

    const goTypeDeclTail = g
      .mode("goTypeDeclTail")
      .skipSpaces()
      .onNewline(g.pop())
      .onDefault(g.toReconsume(goType))
      .rules(
        ...goComments,
        lit("[", "punct", { trans: g.push(goTypeBracket) }),
        lit("=", "oper", { trans: g.to(goType) }),
      );

    const goTypeDecl = g.expect(
      "goTypeDecl",
      ...goComments,
      lit("(", "punct", { trans: g.to(typeGroupLine) }),
      rule(goIdentPat.emit("type"), { trans: g.to(goTypeDeclTail) }),
    );

    const goVarAfterName = g.expect(
      "goVarAfterName",
      ...goComments,
      lit(",", "punct", { trans: g.to(goVarDecl) }),
      ...goTypeStarters("to"),
    );

    goVarDecl
      .skipSpaces()
      .onNewline(g.pop())
      .onDefault(g.popReconsume())
      .rules(...goComments, rule(goIdentPat.emit("var"), { trans: g.to(goVarAfterName) }));

    ctx.inheritRoot(typeGroupBrace, {
      prefix: [lit("{", "punct", { trans: g.push(typeGroupBrace) }), lit("}", "punct", { trans: g.pop() })],
    });
    typeGroupLine
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.toReconsume(typeGroup))
      .rules(
        lit(")", "punct", { trans: g.pop() }),
        ...goComments,
        rule(goIdentPat.emit("type"), { trans: g.push(goTypeDeclTail, { returnTo: typeGroup }) }),
      );
    typeGroup.onNewline(g.to(typeGroupLine));
    ctx.inheritRoot(typeGroup, {
      prefix: [lit(")", "punct", { trans: g.pop() }), lit("{", "punct", { trans: g.push(typeGroupBrace) })],
    });

    const kwRule = (kw: string | readonly string[], target: Parameters<typeof g.push>[0]) =>
      rule(
        p.seq(
          (typeof kw === "string" ? p.lit(kw) : p.choice(...kw)).emit("kwd"),
          p.notLook(p.char(cs.identCont)),
        ),
        { prevNot: cs.identCont, trans: g.push(target) },
      );

    return [
      kwRule("type", goTypeDecl),
      kwRule("func", goFuncHead),
      kwRule("struct", goStructHead),
      kwRule("interface", goIfaceHead),
      kwRule(["chan", "map"], goType),
      kwRule(["var", "const"], goVarDecl),
      lit(":=", "oper"),
      hexFloat({ sep: "_", suffix: "i" }),
    ];
  },
  words: {
    keywords: GO_KEYWORDS,
    types: GO_TYPES,
    constants: GO_CONSTS,
    genericCall: "[]",
  },
  comments: { line: "//", block: ["/*", "*/"] },
  strings: [
    strSpec('"', "'").escape(esc.backslash("hex2", "u4", "u8", "oct3")),
    strSpec("`").multiline(),
  ],
  numberSuffix: "i",
});
