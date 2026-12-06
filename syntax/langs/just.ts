import {
  cs,
  defineLang,
  esc,
  ident,
  identRule,
  lineComment,
  lit,
  number,
  p,
  rule,
  sigil,
  string,
  words,
} from "../dsl/index.ts";

const justDirectives = words({
  kwd: "set alias export unexport import mod",
});

const justExprWords = words({
  kwd: "if else and or",
  const: "true false",
});

const justStrEsc = esc.backslash("uBrace");

const justStrings = [
  string('"', { triple: true, escape: justStrEsc }),
  string("'", { triple: true, escape: esc.none }),
  string("`", { triple: true, escape: esc.none }),
  string('"', { multiline: true, escape: justStrEsc }),
  string("'", { multiline: true, escape: esc.none }),
  string("`", { multiline: true, escape: esc.none }),
] as const;

const justContLine = rule(p.seq("\\", p.newline()).emit("esc"));
const justIdentPat = p.ident(cs.identStart, cs.hyphenIdent);
const justEscOpen = rule(p.seq("{", "{", "{", "{").emit("esc"));

export default defineLang(
  {
    name: "just",
    aliases: ["justfile"],
    group: "shell",
    filenames: ["justfile", ".justfile"],
    extensions: ["just"],
  },
  (g) => {
    const lineStart = g.mode("lineStart");
    const attr = g.mode("attr");
    const expr = g.mode("expr");
    const exprParen = g.mode("exprParen");
    const exprBracket = g.mode("exprBracket");
    const exprBrace = g.mode("exprBrace");
    const interpExpr = g.mode("interpExpr");
    const recipeParams = g.mode("recipeParams");
    const recipeDeps = g.mode("recipeDeps");
    const depCallHead = g.mode("depCallHead");
    const recipeHead = g.mode("recipeHead");
    const recipeBody = g.mode("recipeBody");
    const recipeDblStr = g.mode("recipeDblStr");
    const recipeSglStr = g.mode("recipeSglStr");
    const recipeTickStr = g.mode("recipeTickStr");

    const openInterp = rule(p.seq("{", "{").emit("kwd"), { trans: g.push(interpExpr) });
    const shellDollarVars = [
      rule(p.seq("$", "{", p.balanced("{", "}")).emit("var")),
      rule(p.seq("$", p.char(cs.of("@*#?$!-"))).emit("var")),
      sigil("$", { start: cs.identCont, cont: cs.identCont, emit: "var" }),
    ] as const;

    const exprRules = [
      lineComment("#"),
      ...justStrings,
      rule(p.seq(":", "=").emit("oper")),
      rule(p.seq("=", "~").emit("oper")),
      lit(["=", "!", "?", "+", "/", "&", "|"], "oper"),
      lit("(", "punct", { trans: g.push(exprParen) }),
      lit("[", "punct", { trans: g.push(exprBracket) }),
      lit("{", "punct", { trans: g.push(exprBrace) }),
      lit([",", ":"], "punct"),
      number(),
      identRule({
        start: cs.identStart,
        cont: cs.hyphenIdent,
        table: justExprWords,
        callParen: true,
        fallback: "var",
      }).toRule(),
    ] as const;

    lineStart
      .onNewline(g.to(lineStart))
      .onDefault(g.toReconsume(expr))
      .rules(
        rule(p.seq(p.span(cs.ws, { min: 1 }), p.look(p.char(cs.nl))), { atLineStart: true }),
        rule(p.span(cs.ws, { min: 1 }), { atLineStart: true, trans: g.to(recipeHead) }),
        lineComment("#"),
        lit("[", "punct", { atLineStart: true, trans: g.push(attr) }),
        rule(
          p.seq(
            justIdentPat.classify(justDirectives, "plain", { requireHit: true }),
            p.notLook(p.seq(p.span(cs.ws), ":", p.notLook("="))),
          ),
          { atLineStart: true, trans: g.to(expr) },
        ),
        rule(
          p.seq(justIdentPat.emit("var"), p.look(p.seq(p.span(cs.ws), ":", "="))),
          { atLineStart: true, trans: g.to(expr) },
        ),
        rule(
          p.seq(p.opt(p.lit("@").emit("oper")), justIdentPat.emit("func")),
          { atLineStart: true, trans: g.to(recipeParams) },
        ),
      );

    attr
      .skipSpaces()
      .onNewline(g.stay())
      .rules(
        lineComment("#"),
        lit("]", "punct", { trans: g.pop() }),
        lit(["(", ")", ",", ":"], "punct"),
        ...justStrings,
        ident({ start: cs.identStart, cont: cs.hyphenIdent, fallback: "kwd" }),
      );

    expr.skipSpaces().onNewline(g.to(lineStart)).rules(justContLine, ...exprRules);

    exprParen
      .skipSpaces()
      .onNewline(g.stay())
      .rules(lit(")", "punct", { trans: g.pop() }), ...exprRules);

    exprBracket
      .skipSpaces()
      .onNewline(g.stay())
      .rules(lit("]", "punct", { trans: g.pop() }), ...exprRules);

    exprBrace
      .skipSpaces()
      .onNewline(g.stay())
      .rules(lit("}", "punct", { trans: g.pop() }), ...exprRules);

    interpExpr
      .skipSpaces()
      .onNewline(g.stay())
      .rules(rule(p.seq("}", "}").emit("kwd"), { trans: g.pop() }), ...exprRules);

    recipeParams
      .skipSpaces()
      .onNewline(g.to(lineStart))
      .rules(
        justContLine,
        lineComment("#"),
        lit(":", "punct", { trans: g.to(recipeDeps) }),
        lit(["*", "+", "="], "oper"),
        lit("(", "punct", { trans: g.push(exprParen) }),
        ...justStrings,
        sigil("$", { start: cs.identStart, cont: cs.hyphenIdent, emit: "var" }),
        ident({ start: cs.identStart, cont: cs.hyphenIdent, fallback: "var" }),
      );

    recipeDeps
      .skipSpaces()
      .onNewline(g.to(lineStart))
      .rules(
        justContLine,
        lineComment("#"),
        rule(p.seq("&", "&").emit("oper")),
        lit("(", "punct", { trans: g.push(depCallHead) }),
        ident({ start: cs.identStart, cont: cs.hyphenIdent, fallback: "func" }),
      );

    depCallHead
      .skipSpaces()
      .onNewline(g.stay())
      .onDefault(g.toReconsume(exprParen))
      .rules(
        lit(")", "punct", { trans: g.pop() }),
        ident({ start: cs.identStart, cont: cs.hyphenIdent, fallback: "func", trans: g.to(exprParen) }),
      );

    recipeHead
      .onNewline(g.to(lineStart))
      .onDefault(g.toReconsume(recipeBody))
      .rules(
        rule(p.seq("#", "!", p.span(cs.not("\n"))).emit("cmnt"), { trans: g.to(lineStart) }),
        lineComment("#", { trans: g.to(lineStart) }),
        lit(["@", "-"], "oper"),
      );

    recipeBody.onNewline(g.to(lineStart)).rules(
      justContLine,
      rule(p.seq("\\", p.notLook(p.char(cs.nl)), p.anyUtf8()).emit("esc")),
      justEscOpen,
      openInterp,
      lineComment("#", { prevIn: cs.allWs.union(";") }),
      lit('"', "str", { trans: g.push(recipeDblStr) }),
      lit("'", "str", { trans: g.push(recipeSglStr) }),
      lit("`", "str", { trans: g.push(recipeTickStr) }),
      ...shellDollarVars,
      lit(["|", "&", ";", ">", "<", "="], "oper"),
      lit(["(", ")", "[", "]"], "punct"),
    );

    recipeDblStr
      .defaultKind("str")
      .onNewline(g.pop())
      .rules(
        justEscOpen,
        openInterp,
        lit('"', "str", { trans: g.pop() }),
        ...shellDollarVars,
        rule(p.escape(esc.backslash()).emit("esc")),
      );

    recipeSglStr
      .defaultKind("str")
      .onNewline(g.pop())
      .rules(justEscOpen, openInterp, lit("'", "str", { trans: g.pop() }));

    recipeTickStr
      .defaultKind("str")
      .onNewline(g.pop())
      .rules(
        justEscOpen,
        openInterp,
        lit("`", "str", { trans: g.pop() }),
        ...shellDollarVars,
        rule(p.escape(esc.backslash()).emit("esc")),
      );
  },
);
